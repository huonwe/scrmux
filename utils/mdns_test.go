package utils

import (
	"context"
	"errors"
	"net"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/miekg/dns"
)

func TestDiscoverMDNSInterfacesAndFailures(t *testing.T) {
	targets := []mdnsTarget{
		{iface: net.Interface{Index: 2, Name: "lan"}},
		{iface: net.Interface{Index: 3, Name: "virtual"}},
		{iface: net.Interface{Index: 2, Name: "lan"}, ipv6: true},
	}
	failure := errors.New("unavailable")
	query := func(_ context.Context, _ string, _ time.Duration, target mdnsTarget) ([]MDNSEntry, error) {
		if target.ipv6 {
			return nil, failure
		}
		ip := "192.168.1.1"
		if target.iface.Name == "virtual" {
			ip = "172.20.0.1"
		}
		return []MDNSEntry{{Name: target.iface.Name, Port: 1234, Addresses: []string{ip}}}, nil
	}
	entries, err := discoverMDNS(context.Background(), "_test._tcp", time.Second, targets, query)
	if err != nil {
		t.Fatal(err)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name < entries[j].Name })
	want := []MDNSEntry{
		{Name: "lan", Port: 1234, Addresses: []string{"192.168.1.1"}},
		{Name: "virtual", Port: 1234, Addresses: []string{"172.20.0.1"}},
	}
	if !reflect.DeepEqual(entries, want) {
		t.Fatalf("got %+v, want %+v", entries, want)
	}
	_, err = discoverMDNS(context.Background(), "_test._tcp", time.Second, targets, func(context.Context, string, time.Duration, mdnsTarget) ([]MDNSEntry, error) {
		return nil, failure
	})
	if !errors.Is(err, failure) {
		t.Fatalf("expected all-interface failure, got %v", err)
	}
}

func TestDiscoverMDNSCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{})
	release := make(chan struct{})
	defer close(release)
	done := make(chan error, 1)
	go func() {
		_, err := discoverMDNS(ctx, "_test._tcp", time.Second, []mdnsTarget{{}}, func(context.Context, string, time.Duration, mdnsTarget) ([]MDNSEntry, error) {
			close(started)
			<-release
			return nil, nil
		})
		done <- err
	}()
	<-started
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("cancellation did not return promptly")
	}
}

func TestMDNSRecordsSplitDualStackResponses(t *testing.T) {
	records := newMDNSRecords("_test._tcp", "7")
	for _, rr := range []string{
		"Phone._test._tcp.local. 120 IN SRV 0 0 1234 phone.local.",
		"phone.local. 120 IN AAAA fe80::42",
		"_test._tcp.local. 120 IN PTR Phone._test._tcp.local.",
		"phone.local. 120 IN A 192.0.2.4",
		"phone.local. 120 IN AAAA 2001:db8::4",
		"phone.local. 0 IN A 192.0.2.5",
	} {
		record, err := dns.NewRR(rr)
		if err != nil {
			t.Fatal(err)
		}
		records.add(&dns.Msg{MsgHdr: dns.MsgHdr{Response: true}, Answer: []dns.RR{record}})
	}
	want := []MDNSEntry{{
		Name: "Phone._test._tcp.local.", Port: 1234,
		Addresses: []string{"192.0.2.4", "2001:db8::4", "fe80::42%7"},
	}}
	if got := records.entries(); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if strings.Contains(records.entries()[0].Addresses[0], "%") {
		t.Fatal("IPv4 address must not have a zone")
	}
}
