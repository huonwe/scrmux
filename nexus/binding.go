package nexus

import (
	"log"
	"scrmux/sdriver"
	"sync"
	"sync/atomic"
)

type remoteBinding struct {
	RemoteUUID   string
	RemoteConfig RemoteConfig
	sdriver      sdriver.SDriver

	masterSessionID string
	viewers         map[string]*ViewSession
	viewersSnap     atomic.Pointer[[]*ViewSession] // 无锁快照，供 pumpRemote 极速读取
	stopCh          chan struct{}                  // 用于通知 bind pump 协程退出
	once            sync.Once
}

func (b *remoteBinding) GetMasterSession() *ViewSession {
	if b.masterSessionID == "" {
		return nil
	}
	return b.viewers[b.masterSessionID]
}

func (b *remoteBinding) Close() {
	// _, _, msgChan, _ := b.sdriver.GetReceivers()
	// msgChan <- sdriver.TextMsgEvent{
	// 	Msg: "This remote is is going to be closed",
	// }
	// time.Sleep(time.Millisecond * 100) // 给 pumpRemote 协程一些时间退出
	for _, viewer := range b.viewers {
		viewer.Close()
	}
	b.once.Do(func() {
		close(b.stopCh)
		b.sdriver.Stop()
	})
}

// 2. 媒体泵：从 SDriver 读取 AVBox，零拷贝广播给所有观众
// 合并后的媒体与信令泵
func (b *remoteBinding) pumpRemote() {
	videoCh, audioCh, msgCh, _ := b.sdriver.GetReceivers()

	for {
		// 所有流均已关闭时自动退出
		if videoCh == nil && audioCh == nil && msgCh == nil {
			return
		}

		select {
		case <-b.stopCh:
			return

		case box, ok := <-videoCh:
			if !ok {
				videoCh = nil
				continue
			}
			b.broadcastAV(box)

		case box, ok := <-audioCh:
			if !ok {
				audioCh = nil
				continue
			}
			b.broadcastAV(box)

		case event, ok := <-msgCh:
			if !ok {
				msgCh = nil
				continue
			}
			b.broadcastMsg(event)
		}
	}
}

func (b *remoteBinding) broadcastAV(box sdriver.AVBox) {
	snap := b.viewersSnap.Load()
	if snap == nil {
		return
	}
	for _, viewer := range *snap {
		if box.Type == 0 {
			select {
			case viewer.cacheVideoCh <- box:
			default:
				// log.Printf("[nexus] Dropped video packet for viewer %s due to full cache", viewer.SessionID)
			}
		} else if box.Type == 1 {
			select {
			case viewer.cacheAudioCh <- box:
			default:
				// log.Printf("[nexus] Dropped audio packet for viewer %s due to full cache", viewer.SessionID)
			}
		}
	}
}

func (b *remoteBinding) broadcastMsg(event sdriver.Event) { // 请替换为实际的 event 类型
	snap := b.viewersSnap.Load()
	if snap == nil {
		return
	}
	for _, viewer := range *snap {
		select {
		case viewer.cacheMsgCh <- event: // 由 viewer 内部协程异步串行执行 viewer.HandleMsg(event)
		default:
			log.Printf("[nexus] Dropped msg for viewer %s due to full cache", viewer.SessionID)
		}
	}
}

// 辅助方法：在持有 n.Lock() 时刷新快照
func (b *remoteBinding) refreshSnapshot() {
	snap := make([]*ViewSession, 0, len(b.viewers))
	for _, v := range b.viewers {
		snap = append(snap, v)
	}
	b.viewersSnap.Store(&snap)
}
