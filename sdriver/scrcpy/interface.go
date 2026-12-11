package scrcpy

import (
	"log"
	"scrmux/consts"
	"scrmux/sdriver"
	"time"
)

func (sd *ScrcpyDriver) GetReceivers() (<-chan sdriver.AVBox, <-chan sdriver.AVBox, chan sdriver.Event, chan sdriver.Event) {
	return sd.VideoChan, sd.AudioChan, sd.MsgChan, sd.ControlChan
}

func (sd *ScrcpyDriver) Start() error {
	log.Println("ScrcpyDriver: Start called")
	if sd.videoConn != nil {
		go sd.convertVideoFrame()
	}
	if sd.audioConn != nil {
		if sd.audioTranscoderPath != "" {
			if err := sd.startAACTranscoder(); err != nil {
				sd.Stop()
				return err
			}
		} else {
			go sd.convertAudioFrame()
		}
	}
	if sd.controlConn != nil {
		go sd.transferControlMsg()
	}
	go func() {
		for {
			select {
			case <-sd.ctx.Done():
				return
			default:
				controlEvent := <-sd.ControlChan
				if err := sd.SendEvent(controlEvent); err != nil {
					log.Println("Failed to send control event:", err)
				}
			}
		}
	}()
	return nil
}

func (sd *ScrcpyDriver) UpdateDriverConfig(config map[string]string) error {
	return nil
}

func (sd *ScrcpyDriver) Pause() {
	// sd.stopVideoReader()
}

func (sd *ScrcpyDriver) SendEvent(event sdriver.Event) error {
	switch e := event.(type) {
	case *sdriver.TouchEvent:
		return sd.SendTouchEvent(e)
	case *sdriver.AbsMouseEvent:
		// A click on a touch device is a tap; hovering (a move with no button held) has no touch equivalent.
		if e.Action == sdriver.INPUT_ACTION_MOVE && e.Buttons == 0 {
			return nil
		}
		return sd.SendTouchEvent(&sdriver.TouchEvent{Action: e.Action, PosX: e.PosX, PosY: e.PosY, Pressure: 65535})
	case *sdriver.MouseEvent:
		return sd.SendMouseEvent(e)
	case *sdriver.KeyEvent:
		return sd.SendKeyEvent(e)
	case *sdriver.TextEvent:
		return sd.SendTextEvent(e)
	case sdriver.TextEvent:
		return sd.SendTextEvent(&e)
	case *sdriver.ScrollEvent:
		sd.SendScrollEvent(e)
	case *sdriver.RotateEvent:
		sd.RotateDevice()
	case *sdriver.GetClipboardEvent:
		sd.SendGetClipboardEvent(e)
	case *sdriver.SetClipboardEvent:
		sd.SendSetClipboardEvent(e)
	case *sdriver.UHIDCreateEvent:
		sd.SendUHIDCreateEvent(e)
	case *sdriver.UHIDInputEvent:
		sd.SendUHIDInputEvent(e)
	case *sdriver.UHIDDestroyEvent:
		sd.SendUHIDDestroyEvent(e)
	case *sdriver.IDRReqEvent:
		// sd.sendCachedKeyFrame()
		sd.RequestIDR(false)
	// case *sdriver.AndroidFilePushEvent:
	// 	sd.SendAndroidFilePushEvent(e)
	default:
		log.Printf("ScrcpyDriver: Unhandled event type: %T", event)
	}

	return nil
}

func (sd *ScrcpyDriver) RequestIDR(firstTime bool) {
	if sd.mediaMeta.VideoCodec == consts.CODEC_TYPE_AV1 {
		sd.cacheMutex.Lock()
		shouldRequest := firstTime || time.Since(sd.lastAV1IDRRequest) >= 500*time.Millisecond
		if shouldRequest {
			sd.lastAV1IDRRequest = time.Now()
		}
		sd.cacheMutex.Unlock()
		if shouldRequest {
			sd.sendKeyFrameRequest()
		}
		return
	}
	if len(sd.LastSPS) == 0 && len(sd.LastPPS) == 0 && len(sd.LastVPS) == 0 && len(sd.LastIDR) == 0 {
		sd.sendKeyFrameRequest()
		return
	}

	if firstTime {
		log.Println("Force IDR request, sending cached key frame and video info")
		sd.sendCachedKeyFrame()
		// sd.sendKeyFrameRequest()
		select {
		case sd.MsgChan <- sdriver.UpdateVideoMetaEvent{Width: sd.mediaMeta.Width, Height: sd.mediaMeta.Height}:
		default:
		}
		return
	}
	if time.Since(sd.LastIDRRequestTime) < 2*time.Second {
		// log.Printf("last IDR time request was %.1f seconds ago, sending cached key frame", time.Since(sd.LastIDRRequestTime).Seconds())
		// sd.sendCachedKeyFrame()
		return
	}
	log.Println("Request KeyFrame...")
	sd.sendKeyFrameRequest()
}

func (sd *ScrcpyDriver) Capabilities() sdriver.DriverCaps {
	return sd.capabilities
}

func (sd *ScrcpyDriver) CanControl() bool {
	return sd.capabilities.CanControl
}

func (sd *ScrcpyDriver) MediaMeta() sdriver.MediaMeta {
	return sd.mediaMeta
}

func (sd *ScrcpyDriver) Stop() {
	sd.cancel()
	if sd.videoConn != nil {
		sd.videoConn.Close()
	}
	if sd.audioConn != nil {
		sd.audioConn.Close()
	}
	if sd.controlConn != nil {
		sd.controlConn.Close()
	}
	// sd.adbClient.ReverseRemove(fmt.Sprintf("localabstract:scrcpy_%s", sd.scid))
	// if sd.localMode {
	// 	sd.stopLocalServer()
	// } else {
	sd.adbClient.Stop()
	// }
	if sd.audioTranscoderDone != nil {
		<-sd.audioTranscoderDone
	}
	log.Println("ScrcpyDriver: Stop called, all connections closed and driver stopped")
}
