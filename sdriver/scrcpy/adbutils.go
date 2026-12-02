package scrcpy

import (
	"context"
	"fmt"
	"math/rand"
	"os"
	"os/exec"
	"scrmux/utils"
	"strconv"
	"strings"
	"time"
)

func ExecADB(ctx context.Context, args ...string) error {
	adbPath, err := utils.GetADBPath()
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, adbPath, args...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	err = cmd.Run()
	return err
}

func GenerateSCID() string {
	seed := time.Now().UnixNano() + rand.Int63()
	r := rand.New(rand.NewSource(seed))
	// 生成31位随机整数
	return strconv.FormatInt(int64(r.Uint32()&0x7FFFFFFF), 16)
}

// 将ScrcpyParams转为 key=value 格式的参数列表
func scrcpyParamsToArgs(params map[string]string) []string {
	var args []string

	for k := range params {
		//如果首字母大写，则跳过
		if len(k) > 0 && k[0] >= 'A' && k[0] <= 'Z' {
			continue
		}

		if v := params[k]; v != "" {
			args = append(args, fmt.Sprintf("%s=%s", k, v))
		}
	}
	return args
}

func toScrcpyCommand(options map[string]string) string {
	classpath := options["CLASSPATH"]
	version := options["Version"]
	base := fmt.Sprintf("CLASSPATH=%s app_process / com.genymobile.scrcpy.Server %s ",
		classpath, version)
	args := scrcpyParamsToArgs(options)
	return strings.Join(append([]string{base}, args...), " ")
}
