package webservice

import (
	"fmt"
	"sync"
	"time"
)

type ShareGrant struct {
	token_hash        string
	master_session_id string
	permission        []byte
	expires_at        int64
	revoked_at        int64
	created_at        int64
}

type ShareManager struct {
	sync.RWMutex
	grants map[string]*ShareGrant
}

func NewShareManager() *ShareManager {
	return &ShareManager{
		grants: make(map[string]*ShareGrant),
	}
}

func (sm *ShareManager) addGrant(grant *ShareGrant) {
	sm.Lock()
	defer sm.Unlock()
	sm.grants[grant.token_hash] = grant
}

func (sm *ShareManager) generateTokenHash() string {
	return fmt.Sprintf("%x", time.Now().UnixNano())
}

func (sm *ShareManager) getGrant(token string) *ShareGrant {
	sm.RLock()
	defer sm.RUnlock()
	return sm.grants[token]
}
