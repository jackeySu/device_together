package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	_ "modernc.org/sqlite"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

var root = env("CODEX_HOME", filepath.Join(home, ".codex"))

func env(key, fallback string) string {
	if s := os.Getenv(key); s != "" {
		return s
	}
	return fallback
}
func index(prefix string) *sql.DB {
	files, _ := filepath.Glob(filepath.Join(root, prefix+"_*.sqlite"))
	n := -1
	var file string
	for _, p := range files {
		v, e := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(filepath.Base(p), prefix+"_"), ".sqlite"))
		if e == nil && v > n {
			file = p
			n = v
		}
	}
	if file == "" {
		return nil
	}
	p := filepath.ToSlash(file)
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	u := url.URL{Scheme: "file", Path: p, RawQuery: "mode=ro&_pragma=busy_timeout(500)"}
	db, e := sql.Open("sqlite", u.String())
	if e != nil {
		return nil
	}
	return db
}

var uuid = regexp.MustCompile("^[0-9a-fA-F-]{36}$")

func threads() []M {
	db := index("state")
	if db == nil {
		return nil
	}
	defer db.Close()
	title := "title"
	var col int
	if db.QueryRow("SELECT 1 FROM pragma_table_info('threads') WHERE name='name'").Scan(&col) == nil {
		title = "coalesce(nullif(name,''),title)"
	}
	r, e := db.Query("SELECT id,substr(coalesce(" + title + ",'未命名会话'),1,76),coalesce(cwd,''),archived,updated_at FROM threads WHERE source IN ('vscode','cli','appServer','app_server') ORDER BY updated_at DESC LIMIT 300")
	if e != nil {
		return nil
	}
	defer r.Close()
	list := []M{}
	for r.Next() {
		var id, label, cwd string
		var archived bool
		var updated int64
		if r.Scan(&id, &label, &cwd, &archived, &updated) == nil && uuid.MatchString(id) {
			list = append(list, M{"id": id, "label": label, "project": filepath.Base(cwd), "updated": updated, "archived": archived})
		}
	}
	return list
}
func known(id string, write bool) bool {
	for _, t := range threads() {
		if t["id"] == id && (!write || t["archived"] == false) {
			return true
		}
	}
	return false
}
func output(cmd *exec.Cmd, timeout time.Duration) (string, error) {
	cmd.WaitDelay = time.Second
	pipe, e := cmd.StdoutPipe()
	if e != nil {
		return "", e
	}
	if e = cmd.Start(); e != nil {
		return "", e
	}
	timer := time.AfterFunc(timeout, func() { cmd.Process.Kill(); pipe.Close() })
	defer timer.Stop()
	var b strings.Builder
	_, e = io.Copy(&b, pipe)
	err := cmd.Wait()
	if e != nil {
		return "", e
	}
	return b.String(), err
}

var opened = regexp.MustCompile(`(?im)(^|/|^")(ChatGPT|Codex)(\.exe",|$)`)
var cli string
var nextCheck time.Time

func status() M {
	list := threads()
	info := M{"os": platform, "threads": []M{}, "projects": projects(), "history": true, "settings": false, "state": "索引不可用"}
	if list == nil {
		return info
	}
	info["threads"] = list
	if time.Now().After(nextCheck) {
		nextCheck = time.Now().Add(time.Minute)
		cli = ""
		for _, p := range append(candidates(), "codex") {
			path, e := exec.LookPath(p)
			if e != nil {
				continue
			}
			if s, e := output(command(path, "queue", "--help"), 4*time.Second); e == nil && strings.Contains(s, "--thread") {
				cli = path
				break
			}
		}
	}
	info["settings"] = cli != ""
	s, e := output(processes(), 4*time.Second)
	switch {
	case e != nil:
		info["state"] = "检测受限"
	case !opened.MatchString(s):
		info["state"] = "未打开"
	case cli == "":
		info["state"] = "缺少 CLI"
	default:
		info["state"] = "已打开"
	}
	return info
}
func runJob(job M) string {
	id := str(job["thread"])
	if !known(id, true) || cli == "" {
		return "目标不可用"
	}
	if job["kind"] == "settings" {
		return apply(job)
	}
	msg := str(job["text"])
	if msg == "" || len(msg) > 8000 || status()["state"] != "已打开" {
		return "目标不可用"
	}
	if _, e := output(command(cli, "queue", "--thread", id, "--message", msg), 12*time.Second); e != nil {
		return "入队失败，请检查设备上的 Codex"
	}
	return "已入队"
}

type Turn struct {
	ID       string                    `json:"id"`
	Seq      int64                     `json:"seq"`
	Status   string                    `json:"status"`
	Started  any                       `json:"started"`
	Ended    any                       `json:"ended"`
	Messages []M                       `json:"messages"`
	Tools    map[string]map[string]int `json:"tools"`
}

func history(q M) M {
	fail := M{"error": "无法读取该设备的历史索引"}
	id := str(q["thread"])
	if !known(id, false) {
		return fail
	}
	db := index("thread_history")
	if db == nil {
		return fail
	}
	defer db.Close()
	tx, e := db.Begin()
	if e != nil {
		return fail
	}
	defer tx.Rollback()
	rows, e := tx.Query("SELECT turn_id,rollout_ordinal,status,started_at,completed_at FROM thread_turns WHERE thread_id=? AND rollout_ordinal<coalesce(?,9007199254740991) ORDER BY rollout_ordinal DESC LIMIT 13", id, q["before"])
	if e != nil {
		return fail
	}
	turns := []Turn{}
	for rows.Next() {
		t := Turn{Messages: []M{}, Tools: map[string]map[string]int{}}
		if rows.Scan(&t.ID, &t.Seq, &t.Status, &t.Started, &t.Ended) != nil {
			return fail
		}
		turns = append(turns, t)
	}
	if rows.Err() != nil {
		return fail
	}
	more := len(turns) > 12
	if more {
		turns = turns[:12]
	}
	slices.Reverse(turns)
	for i := range turns {
		t := &turns[i]
		r, e := tx.Query(`SELECT item_type,created_at_ms,CASE WHEN item_type IN ('agentMessage','userMessage') THEN item_json ELSE json_extract(item_json,'$.status') END FROM thread_items WHERE thread_id=? AND turn_id=? AND item_type IN ('userMessage','agentMessage','commandExecution','fileChange','webSearch','mcpToolCall','imageGeneration','imageView') ORDER BY rollout_ordinal`, id, t.ID)
		if e != nil {
			return fail
		}
		for r.Next() {
			var kind string
			var stamp any
			var v sql.NullString
			if r.Scan(&kind, &stamp, &v) != nil {
				return fail
			}
			switch kind {
			case "userMessage", "agentMessage":
				var item struct {
					Text      string
					Content   []struct{ Type, Text string }
					Questions []struct {
						Title   string   `json:"title"`
						Options []string `json:"options"`
					}
				}
				if json.Unmarshal([]byte(v.String), &item) != nil {
					continue
				}
				if kind == "userMessage" {
					texts := []string{}
					for _, part := range item.Content {
						if part.Type == "text" {
							texts = append(texts, part.Text)
						} else {
							texts = append(texts, "[附件或引用]")
						}
					}
					t.Messages = append(t.Messages, M{"role": "user", "text": strings.Join(texts, "\n"), "stamp": stamp})
				} else if item.Text != "" || len(item.Questions) > 0 {
					for i := range item.Questions {
						if item.Questions[i].Options == nil {
							item.Questions[i].Options = []string{}
						}
					}
					t.Messages = append(t.Messages, M{"role": "agent", "text": item.Text, "stamp": stamp, "questions": item.Questions})
				}
			default:
				g := t.Tools[kind]
				if g == nil {
					g = map[string]int{"count": 0, "failed": 0, "running": 0}
					t.Tools[kind] = g
				}
				g["count"]++
				if v.String == "failed" {
					g["failed"]++
				}
				if v.String == "inProgress" && t.Status == "inProgress" {
					g["running"]++
				}
			}
		}
		if r.Err() != nil {
			return fail
		}
	}
	data := M{"turns": turns, "more": more, "queued": nil}
	if q["before"] == nil {
		if db := index("queue"); db != nil {
			defer db.Close()
			var count int
			if db.QueryRow("SELECT count(*) FROM queued_items WHERE thread_id=?", id).Scan(&count) == nil {
				data["queued"] = count
			}
		}
		data["settings"] = settings(id)
	}
	b, _ := json.Marshal(data)
	digest := fmt.Sprintf("%x", sha256.Sum256(b))
	if digest == q["version"] {
		return M{"unchanged": true}
	}
	data["version"] = digest
	return data
}
