package utils

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
)

// GetADBPath returns the path to the ADB executable.
// It checks the current directory, then the system PATH.
// If not found, it downloads ADB from Google's repository.
func GetADBPath() (string, error) {
	exeName := "adb"
	if runtime.GOOS == "windows" {
		exeName = "adb.exe"
	}

	// 1. Check local directory
	localPath, err := filepath.Abs(exeName)
	if err == nil {
		if _, err := os.Stat(localPath); err == nil {
			return localPath, nil
		}
	}
	// 2. Check PATH
	if path, err := exec.LookPath("adb"); err == nil {
		return path, nil
	}

	// 3. Download
	fmt.Println("ADB not found. Downloading...")
	if err := downloadADB(); err != nil {
		return "", fmt.Errorf("failed to download ADB: %v", err)
	}

	// Return local path after download
	return localPath, nil
}

func downloadADB() error {
	var url string
	switch runtime.GOOS {
	case "windows":
		url = "https://dl.google.com/android/repository/platform-tools-latest-windows.zip"
	case "linux":
		url = "https://dl.google.com/android/repository/platform-tools-latest-linux.zip"
	case "darwin":
		url = "https://dl.google.com/android/repository/platform-tools-latest-darwin.zip"
	default:
		return fmt.Errorf("unsupported OS: %s", runtime.GOOS)
	}

	resp, err := http.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	// Create a temporary file for the zip
	tmpFile, err := os.CreateTemp("", "platform-tools-*.zip")
	if err != nil {
		return err
	}
	defer os.Remove(tmpFile.Name())

	_, err = io.Copy(tmpFile, resp.Body)
	if err != nil {
		return err
	}
	tmpFile.Close()

	// Unzip
	return unzipADB(tmpFile.Name())
}

func unzipADB(src string) error {
	r, err := zip.OpenReader(src)
	if err != nil {
		return err
	}
	defer r.Close()

	for _, f := range r.File {
		// We only need adb and its dependencies (dlls on windows)
		// They are inside "platform-tools/" folder in the zip
		name := f.Name
		if !strings.HasPrefix(name, "platform-tools/") {
			continue
		}

		baseName := filepath.Base(name)
		if baseName == "" {
			continue
		}

		// Filter files we need
		needed := false
		if baseName == "adb" || baseName == "adb.exe" {
			needed = true
		} else if runtime.GOOS == "windows" && (strings.HasSuffix(baseName, ".dll")) {
			// AdbWinApi.dll, AdbWinUsbApi.dll
			needed = true
		}

		if needed {
			// Extract to current directory
			outFile, err := os.OpenFile(baseName, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, f.Mode())
			if err != nil {
				return err
			}

			rc, err := f.Open()
			if err != nil {
				outFile.Close()
				return err
			}

			_, err = io.Copy(outFile, rc)
			outFile.Close()
			rc.Close()

			if err != nil {
				return err
			}
		}
	}
	return nil
}

func ListAndroidApps(deviceID string) ([]string, error) {
	adb, err := GetADBPath()
	if err != nil {
		return nil, err
	}
	script := `pm list packages -3`
	cmd := exec.Command(adb, "-s", deviceID, "shell", script)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("adb 执行失败: %w, 输出: %s", err, stderr.String())
	}
	lines := strings.Split(string(out), "\n")
	var packages []string
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "package:") {
			packages = append(packages, strings.TrimPrefix(line, "package:"))
		}
	}
	return packages, nil
}

// 直接接收 io.Reader 和已知字节大小，内存占用恒定在几十 KB
func InstallAPKStream(reader io.Reader, size int64, deviceID string) error {
	adbPath, err := GetADBPath()
	if err != nil {
		return err
	}

	cmd := exec.Command(adbPath, "-s", deviceID, "shell", "pm", "install", "-r", "-t", "-S", fmt.Sprintf("%d", size))
	cmd.Stdin = reader // 直接绑定网络流，不经 []byte 中转

	out, err := cmd.CombinedOutput()
	outputStr := string(out)
	if err != nil {
		return fmt.Errorf("adb 执行失败: %w, 输出: %s", err, outputStr)
	}
	if !strings.Contains(outputStr, "Success") {
		return fmt.Errorf("APK 安装失败: %s", strings.TrimSpace(outputStr))
	}

	return nil
}

func PushFileStream(reader io.Reader, size int64, remotePath string, deviceID string) error {
	adbPath, err := GetADBPath()
	if err != nil {
		return err
	}

	// 对路径做单引号转义，防止路径中包含空格或特殊字符
	escapedPath := "'" + strings.ReplaceAll(remotePath, "'", `'\''`) + "'"
	cmd := exec.Command(adbPath, "-s", deviceID, "shell", fmt.Sprintf("cat > %s", escapedPath))

	cmd.Stdin = reader
	out, err := cmd.CombinedOutput()
	outputStr := string(out)
	if err != nil {
		return fmt.Errorf("adb 执行失败: %w, 输出: %s", err, outputStr)
	}
	return nil
}

type AndroidFile struct {
	Name  string `json:"name"`
	IsDir bool   `json:"is_dir"`
}

var ErrAndroidFileAccess = errors.New("Android path is inaccessible")

func androidShellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'\''`) + "'"
}

// Android's shell expands the directory entries and emits NUL-delimited names.
func ListAndroidFiles(ctx context.Context, deviceID, dir string) ([]AndroidFile, error) {
	adb, err := GetADBPath()
	if err != nil {
		return nil, err
	}
	script := `dir=` + androidShellQuote(dir) + `
if [ ! -d "$dir" ] || [ ! -r "$dir" ] || [ ! -x "$dir" ]; then exit 13; fi
for entry in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    if [ -d "$entry" ]; then kind=d; elif [ -f "$entry" ]; then kind=f; else continue; fi
    printf '%s\0%s\0' "${entry##*/}" "$kind"
done`
	cmd := exec.CommandContext(ctx, adb, "-s", deviceID, "shell", "-T", script)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) && exitErr.ExitCode() == 13 {
			return nil, ErrAndroidFileAccess
		}
		return nil, fmt.Errorf("adb list files: %w: %s", err, strings.TrimSpace(stderr.String()))
	}
	files := make([]AndroidFile, 0)
	if len(out) > 0 {
		fields := bytes.Split(out, []byte{0})
		if len(fields)%2 != 1 || len(fields[len(fields)-1]) != 0 {
			return nil, errors.New("invalid adb directory listing")
		}
		for i := 0; i < len(fields)-1; i += 2 {
			if len(fields[i]) == 0 || (string(fields[i+1]) != "d" && string(fields[i+1]) != "f") {
				return nil, errors.New("invalid adb directory entry")
			}
			files = append(files, AndroidFile{Name: string(fields[i]), IsDir: string(fields[i+1]) == "d"})
		}
	}
	sort.Slice(files, func(i, j int) bool {
		if files[i].IsDir != files[j].IsDir {
			return files[i].IsDir
		}
		return files[i].Name < files[j].Name
	})
	return files, nil
}

// OpenAndroidFile returns a running adb command so callers can stream its output.
func OpenAndroidFile(ctx context.Context, deviceID, remotePath string) (*exec.Cmd, io.ReadCloser, *bytes.Buffer, error) {
	adb, err := GetADBPath()
	if err != nil {
		return nil, nil, nil, err
	}
	script := `file=` + androidShellQuote(remotePath) + `
if [ ! -f "$file" ] || [ ! -r "$file" ]; then exit 13; fi
cat -- "$file"`
	cmd := exec.CommandContext(ctx, adb, "-s", deviceID, "shell", "-T", script)
	stderr := new(bytes.Buffer)
	cmd.Stderr = stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, nil, nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, nil, nil, err
	}
	return cmd, out, stderr, nil
}
