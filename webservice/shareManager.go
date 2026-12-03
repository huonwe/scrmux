package webservice

import (
	"crypto/rand"
	"scrmux/nexus"
	"sync"
	"time"
)

type ShareGrant struct {
	token_hash        string
	master_session_id string
	permission        nexus.Permission
	expires_at        int64
	revoked_at        int64
	created_at        int64
}

type ShareManager struct {
	sync.RWMutex
	grants map[string]*ShareGrant
}

func NewShareManager() *ShareManager {
	sm := &ShareManager{
		grants: make(map[string]*ShareGrant),
	}
	go sm.cleanExpired()
	return sm
}

func (sm *ShareManager) cleanExpired() {
	for {
		time.Sleep(1 * time.Minute)
		sm.Lock()
		now := time.Now().Unix()
		for token, grant := range sm.grants {
			if grant.expires_at > 0 && grant.expires_at <= now {
				delete(sm.grants, token)
			}
		}
		sm.Unlock()
	}
}

func (sm *ShareManager) addGrant(grant *ShareGrant) {
	sm.Lock()
	defer sm.Unlock()
	sm.grants[grant.token_hash] = grant
}

func (sm *ShareManager) generateTokenHash() string {
	// 自动调用操作系统级 CSPRNG，出错时内部会直接 panic
	return rand.Text()
}
func (sm *ShareManager) getGrant(token string) *ShareGrant {
	sm.RLock()
	defer sm.RUnlock()
	return sm.grants[token]
}
