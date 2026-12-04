package gamestream

import (
	"scrmux/sdriver"
	"strings"
	"testing"
)

func TestTextEventRejectsUntypeableCharacters(t *testing.T) {
	d := &Driver{}
	if err := d.SendEvent(&sdriver.TextEvent{Text: "hello"}); err == nil || !strings.Contains(err.Error(), "control connection") {
		t.Fatalf("got %v", err)
	}
	if err := d.sendTextEvent("héllo"); err == nil || !strings.Contains(err.Error(), "cannot be typed") {
		t.Fatalf("got %v", err)
	}
}

func TestRuneToVK(t *testing.T) {
	for r, want := range map[rune]struct {
		vk    uint16
		shift bool
	}{'a': {0x41, false}, 'A': {0x41, true}, '1': {0x31, false}, '!': {0x31, true}, '@': {0x32, true}, '/': {0xBF, false}, '?': {0xBF, true}, '\n': {0x0D, false}} {
		vk, shift, ok := runeToVK(r)
		if !ok || vk != want.vk || shift != want.shift {
			t.Errorf("%q: vk=%#x shift=%v ok=%v", r, vk, shift, ok)
		}
	}
}
