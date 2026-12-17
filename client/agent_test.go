package main

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestHistory(t *testing.T) {
	old := root
	root = t.TempDir()
	defer func() { root = old }()
	id := "11111111-1111-1111-1111-111111111111"
	build := func(name, stmt string) {
		db, e := sql.Open("sqlite", filepath.Join(root, name+"_1.sqlite"))
		if e != nil {
			t.Fatal(e)
		}
		defer db.Close()
		if _, e = db.Exec(strings.ReplaceAll(stmt, "UUID", id)); e != nil {
			t.Fatal(e)
		}
	}
	build("state", `CREATE TABLE threads(id,title,cwd,archived,updated_at,source,model,model_provider,reasoning_effort);
 INSERT INTO threads VALUES('UUID','Test','/tmp/project',0,123,'cli','m1','openai','high')`)
	build("thread_history", `CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at);
 CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,created_at_ms,item_json);
 INSERT INTO thread_turns VALUES('UUID','t',1,'inProgress',0,NULL);
 INSERT INTO thread_items VALUES('UUID','t',1,'userMessage',1,'{"content":[{"type":"text","text":"hi"}]}'),
 ('UUID','t',2,'agentMessage',2,'{"text":"ok","questions":[{"title":"now?"}]}'),
 ('UUID','t',3,'commandExecution',3,'{"status":"inProgress","command":"PRIVATE"}')`)
	os.WriteFile(filepath.Join(root, "models_cache.json"), []byte(`{"models":[{"slug":"m1","visibility":"list","supported_reasoning_levels":[{"effort":"high"}]}]}`), 0600)
	data := history(M{"thread": id})
	b, _ := json.Marshal(data)
	for _, s := range []string{"hi", "now?", `"running":1`, `"levels":["high"]`} {
		if !strings.Contains(string(b), s) {
			t.Fatalf("missing %s in %s", s, b)
		}
	}
	if strings.Contains(string(b), "PRIVATE") || idle(id) || history(M{"thread": id, "version": data["version"]})["unchanged"] != true {
		t.Fatal("history filtering or cache failed")
	}
}
func TestConnection(t *testing.T) {
	oldCert, oldAddr := certB64, address
	defer func() { certB64 = oldCert; address = oldAddr }()
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/discover" {
			if r.Header.Get("Authorization") != "" {
				t.Error("secret during discovery")
			}
			w.Write([]byte(`{"app":"Device Together"}`))
			return
		}
		if r.Header.Get("Authorization") != "Bearer temporary" {
			t.Error("bad auth")
		}
		w.Write([]byte(`{"state":"accepted"}`))
	}))
	defer srv.Close()
	address = srv.Listener.Addr().String()
	certB64 = base64.StdEncoding.EncodeToString(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw}))
	h, e := discover()
	if e != nil {
		t.Fatal(e)
	}
	h.key = "temporary"
	out, e := h.call("/join/poll", M{})
	if e != nil || out["state"] != "accepted" {
		t.Fatal(e)
	}
}
