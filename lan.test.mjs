import test from 'node:test'
import assert from 'node:assert/strict'
import {neighbors,established} from './lan.mjs'
test('ignore multicast, incomplete, off-subnet and broadcast records',()=>{
 const arp='? (192.0.2.9) at 2:a:0:1:23:ff on en1\n? (192.0.2.255) at ff:ff:ff:ff:ff:ff on en1\n? (192.0.2.4) at (incomplete) on en1\n? (10.1.1.1) at 10:20:30:40:50:60 on en1\n? (224.0.0.251) at 1:0:5e:0:0:fb on en1'
 const list=s=>[...neighbors(s,'192.0.2.2','255.255.255.0')]
 assert.deepEqual(list(arp),[['02:0A:00:01:23:FF','192.0.2.9']])
 assert.equal(list(arp.replace('.9)', '.48)'))[0][0],list(arp)[0][0])
 assert.notEqual(list(arp.replace('2:a:', '4:a:'))[0][0],list(arp)[0][0])
})
test('connected peers require established TCP to this LAN interface',()=>{
 const peers=established('tcp4 0 0 192.0.2.2.444 192.0.2.4.888 ESTABLISHED\ntcp4 0 0 192.0.2.2.444 192.0.2.7.888 TIME_WAIT','192.0.2.2')
 assert.deepEqual([...peers],['192.0.2.4'])
})
