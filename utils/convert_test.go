package utils

import "testing"

func TestParseBitrateMbpsAndLegacyValues(t *testing.T) {
	for _, tc := range []struct {
		input string
		want  int
	}{
		{"1M", 1_000_000},
		{"100M", 100_000_000},
		{"8000000", 8_000_000},
		{"1500K", 1_500_000},
	} {
		got, err := ParseBitrate(tc.input)
		if err != nil || got != tc.want {
			t.Errorf("ParseBitrate(%q) = %d, %v; want %d", tc.input, got, err, tc.want)
		}
	}
}
