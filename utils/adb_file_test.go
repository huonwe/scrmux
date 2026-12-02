package utils

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"
)

func TestAndroidFiles(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("fake adb uses a POSIX shell")
	}
	dir := t.TempDir()
	adb := "#!/bin/sh\n[ \"$1\" = -s ] && [ \"$2\" = test-device ] && [ \"$3\" = shell ] && [ \"$4\" = -T ] || exit 1\nexec /bin/sh -c \"$5\"\n"
	if err := os.WriteFile(filepath.Join(dir, "adb"), []byte(adb), 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	filesDir := filepath.Join(dir, "files ' $(false)")
	if err := os.Mkdir(filesDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(filesDir, ".hidden dir"), 0755); err != nil {
		t.Fatal(err)
	}
	name := "file ' \n.txt"
	if err := os.WriteFile(filepath.Join(filesDir, name), []byte("hello\x00world"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filesDir, "empty"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	files, err := ListAndroidFiles(context.Background(), "test-device", filesDir)
	if err != nil {
		t.Fatal(err)
	}
	want := []AndroidFile{{Name: ".hidden dir", IsDir: true}, {Name: "empty"}, {Name: name}}
	if !reflect.DeepEqual(files, want) {
		t.Fatalf("files = %#v; want %#v", files, want)
	}
	if _, err := ListAndroidFiles(context.Background(), "test-device", filepath.Join(filesDir, "missing")); !errors.Is(err, ErrAndroidFileAccess) {
		t.Fatalf("missing directory error = %v", err)
	}
	for _, tt := range []struct {
		name, content string
	}{
		{name, "hello\x00world"},
		{"empty", ""},
	} {
		cmd, output, stderr, err := OpenAndroidFile(context.Background(), "test-device", filepath.Join(filesDir, tt.name))
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(output)
		if err != nil {
			t.Fatal(err)
		}
		if err := cmd.Wait(); err != nil {
			t.Fatalf("adb download: %v: %s", err, stderr)
		}
		if string(data) != tt.content {
			t.Fatalf("downloaded %q, want %q", data, tt.content)
		}
	}
}
