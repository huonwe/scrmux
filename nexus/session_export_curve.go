package nexus

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"time"
)

type Point struct {
	X uint32 `json:"x" jsonschema:"Normalized X coordinate from 0 (left edge) to 65535 (right edge)"`
	Y uint32 `json:"y" jsonschema:"Normalized Y coordinate from 0 (top edge) to 65535 (bottom edge)"`
}

type CurveMode string

const (
	// CurveModeCatmullRom 默认模式：平滑穿过所有锚点，最适合大模型直接给路径点
	CurveModeCatmullRom CurveMode = "catmull_rom"
	// CurveModeLinear 折线模式：点之间直线连接（适合多边形、九宫格解锁、带尖角的图形）
	CurveModeLinear CurveMode = "linear"
	// CurveModeBezier 贝塞尔模式：支持 3 点二次、4/7/10... 点分段三次（SVG C 语义）及任意阶 De Casteljau
	CurveModeBezier CurveMode = "bezier"
)

type fpoint struct {
	x, y float64
}

// Curve 沿任意曲线平滑拖动/绘制，支持 Android 触控与桌面鼠标，并兼容 release=false 续接。
// 当 durationMs == 0 时，会根据曲线总弧长自动估算合理的绘制耗时。
func (s *ViewSession) Curve(
	points []Point,
	mode CurveMode,
	holdMs, durationMs, settleMs uint32,
	release bool,
) error {
	if len(points) == 0 {
		return errors.New("curve requires at least one point")
	}
	for _, p := range points {
		if err := validateCoordinates(p.X, p.Y); err != nil {
			return err
		}
	}
	if mode == "" {
		mode = CurveModeCatmullRom
	}
	switch mode {
	case CurveModeCatmullRom, CurveModeLinear, CurveModeBezier:
	default:
		return fmt.Errorf("unsupported curve mode: %q", mode)
	}

	holdMs = clampDurationMs(holdMs, 0)
	settleMs = clampDurationMs(settleMs, 0)
	isAndroid := s.deviceCaps.IsAndroid()

	s.inputActionMutex.Lock()
	defer s.inputActionMutex.Unlock()

	if s.PointerState.active && s.PointerState.isAndroid != isAndroid {
		_ = s.releasePointerLocked()
	}

	// 组装实际控制点：若已处于按压状态，从当前位置无缝续接
	ctrl := make([]fpoint, 0, len(points)+1)
	continued := s.PointerState.active
	if continued {
		start := fpoint{float64(s.PointerState.lastX), float64(s.PointerState.lastY)}
		if points[0].X != s.PointerState.lastX || points[0].Y != s.PointerState.lastY {
			ctrl = append(ctrl, start)
		}
	}
	for _, p := range points {
		fp := fpoint{float64(p.X), float64(p.Y)}
		// 非贝塞尔模式下过滤连续重复点，避免退化段
		if mode != CurveModeBezier && len(ctrl) > 0 && ctrl[len(ctrl)-1] == fp {
			continue
		}
		ctrl = append(ctrl, fp)
	}

	if !continued && len(ctrl) < 2 {
		return errors.New("curve requires at least 2 distinct points")
	}

	// 按下起点（仅首次绘制时执行）
	startX := clampCoord(ctrl[0].x)
	startY := clampCoord(ctrl[0].y)
	if !continued {
		if err := s.pointerDownLocked(isAndroid, startX, startY); err != nil {
			return err
		}
		// 立即标记 active，确保后续中途出错时 releasePointerLocked 能正确发送 UP 防止卡键
		s.PointerState.active = true
		s.PointerState.isAndroid = isAndroid
		s.PointerState.hasPos = true
		s.PointerState.lastX = startX
		s.PointerState.lastY = startY

		if holdMs > 0 {
			time.Sleep(time.Duration(holdMs) * time.Millisecond)
		}
	}

	// 若续接且所有点与当前位置重合，跳过插值
	if len(ctrl) < 2 {
		return s.finishCurveLocked(isAndroid, startX, startY, settleMs, release)
	}

	// 1. 生成高密度离散折线 + 累计弧长表
	sampled := buildCurveSamples(ctrl, mode)
	cumLen := make([]float64, len(sampled))
	for i := 1; i < len(sampled); i++ {
		cumLen[i] = cumLen[i-1] + math.Hypot(sampled[i].x-sampled[i-1].x, sampled[i].y-sampled[i-1].y)
	}
	totalLen := cumLen[len(cumLen)-1]

	// 2. 自动耗时：默认约 65535 距离（一整屏跨度）用 600ms，最低 200ms
	if durationMs == 0 {
		autoMs := uint32(math.Round(totalLen / 65535.0 * 600.0))
		if autoMs < 200 {
			autoMs = 200
		}
		durationMs = clampDurationMs(autoMs, 300)
	} else {
		durationMs = clampDurationMs(durationMs, 300)
	}

	// 3. 按固定 100Hz 回报率沿弧长匀速插值发包
	prevX, prevY := startX, startY
	err := interpolateSteps(durationMs, 2, func(progress float64) error {
		p := sampleByArcLength(sampled, cumLen, progress*totalLen)
		curX, curY := clampCoord(p.x), clampCoord(p.y)
		if curX == prevX && curY == prevY {
			return nil
		}
		prevX, prevY = curX, curY
		return s.pointerMoveLocked(isAndroid, curX, curY)
	})

	s.PointerState.isAndroid = isAndroid
	s.PointerState.hasPos = true
	s.PointerState.lastX, s.PointerState.lastY = prevX, prevY

	if err != nil {
		return errors.Join(err, s.releasePointerLocked())
	}

	return s.finishCurveLocked(isAndroid, prevX, prevY, settleMs, release)
}

func (s *ViewSession) finishCurveLocked(isAndroid bool, x, y, settleMs uint32, release bool) error {
	if settleMs > 0 {
		time.Sleep(time.Duration(settleMs) * time.Millisecond)
	}
	if release {
		return s.releasePointerLocked()
	}
	s.armPointerWatchdogLocked(isAndroid, x, y)
	return nil
}

func clampCoord(v float64) uint32 {
	r := math.Round(v)
	if r < 0 {
		return 0
	}
	if r > 65535 {
		return 65535
	}
	return uint32(r)
}

func sampleByArcLength(pts []fpoint, cumLen []float64, targetDist float64) fpoint {
	n := len(pts)
	if targetDist <= 0 || n == 1 {
		return pts[0]
	}
	if targetDist >= cumLen[n-1] {
		return pts[n-1]
	}
	idx := sort.SearchFloat64s(cumLen, targetDist)
	if idx == 0 {
		return pts[0]
	}
	segLen := cumLen[idx] - cumLen[idx-1]
	if segLen <= 1e-9 {
		return pts[idx]
	}
	t := (targetDist - cumLen[idx-1]) / segLen
	return fpoint{
		x: pts[idx-1].x + (pts[idx].x-pts[idx-1].x)*t,
		y: pts[idx-1].y + (pts[idx].y-pts[idx-1].y)*t,
	}
}

func buildCurveSamples(ctrl []fpoint, mode CurveMode) []fpoint {
	const samplesPerSeg = 24

	switch mode {
	case CurveModeLinear:
		return ctrl

	case CurveModeBezier:
		return sampleBezier(ctrl, samplesPerSeg)

	default: // CurveModeCatmullRom
		if len(ctrl) == 2 {
			return ctrl
		}
		return sampleCatmullRom(ctrl, samplesPerSeg)
	}
}

// sampleCatmullRom 使用向心 Catmull-Rom (alpha=0.5) 进行插值，避免尖角和自交回环
func sampleCatmullRom(pts []fpoint, samplesPerSeg int) []fpoint {
	n := len(pts)
	closed := n >= 4 && math.Hypot(pts[0].x-pts[n-1].x, pts[0].y-pts[n-1].y) < 1e-3

	out := make([]fpoint, 0, (n-1)*samplesPerSeg+1)
	out = append(out, pts[0])

	for i := 0; i < n-1; i++ {
		p1, p2 := pts[i], pts[i+1]

		var p0 fpoint
		if i == 0 {
			if closed {
				p0 = pts[n-2] // 闭合曲线无缝衔接切线
			} else {
				p0 = fpoint{2*p1.x - p2.x, 2*p1.y - p2.y}
			}
		} else {
			p0 = pts[i-1]
		}

		var p3 fpoint
		if i+2 >= n {
			if closed {
				p3 = pts[1]
			} else {
				p3 = fpoint{2*p2.x - p1.x, 2*p2.y - p1.y}
			}
		} else {
			p3 = pts[i+2]
		}

		for s := 1; s <= samplesPerSeg; s++ {
			u := float64(s) / float64(samplesPerSeg)
			out = append(out, evalCentripetalCR(p0, p1, p2, p3, u))
		}
	}
	return out
}

func evalCentripetalCR(p0, p1, p2, p3 fpoint, u float64) fpoint {
	dt := func(a, b fpoint) float64 {
		d := math.Hypot(b.x-a.x, b.y-a.y)
		if d < 1e-6 {
			return 1e-3
		}
		return math.Sqrt(d) // alpha = 0.5
	}

	t0 := 0.0
	t1 := t0 + dt(p0, p1)
	t2 := t1 + dt(p1, p2)
	t3 := t2 + dt(p2, p3)
	t := t1 + u*(t2-t1)

	lerp := func(a, b fpoint, ta, tb float64) fpoint {
		w1 := (tb - t) / (tb - ta)
		w2 := (t - ta) / (tb - ta)
		return fpoint{w1*a.x + w2*b.x, w1*a.y + w2*b.y}
	}

	a1 := lerp(p0, p1, t0, t1)
	a2 := lerp(p1, p2, t1, t2)
	a3 := lerp(p2, p3, t2, t3)
	b1 := lerp(a1, a2, t0, t2)
	b2 := lerp(a2, a3, t1, t3)
	return lerp(b1, b2, t1, t2)
}

func sampleBezier(ctrl []fpoint, samplesPerSeg int) []fpoint {
	n := len(ctrl)
	// 分段三次贝塞尔：4, 7, 10... 个点（与 SVG C 指令一致）
	if n >= 4 && (n-1)%3 == 0 {
		segs := (n - 1) / 3
		out := make([]fpoint, 0, segs*samplesPerSeg+1)
		out = append(out, ctrl[0])
		for i := 0; i < n-1; i += 3 {
			p0, p1, p2, p3 := ctrl[i], ctrl[i+1], ctrl[i+2], ctrl[i+3]
			for s := 1; s <= samplesPerSeg; s++ {
				t := float64(s) / float64(samplesPerSeg)
				u := 1 - t
				out = append(out, fpoint{
					x: u*u*u*p0.x + 3*u*u*t*p1.x + 3*u*t*t*p2.x + t*t*t*p3.x,
					y: u*u*u*p0.y + 3*u*u*t*p1.y + 3*u*t*t*p2.y + t*t*t*p3.y,
				})
			}
		}
		return out
	}

	// 兜底：任意点数（含 3 点二次贝塞尔）均使用 De Casteljau 算法
	totalSteps := samplesPerSeg * max(1, n-1)
	out := make([]fpoint, 0, totalSteps+1)
	buf := make([]fpoint, n)
	for s := 0; s <= totalSteps; s++ {
		t := float64(s) / float64(totalSteps)
		copy(buf, ctrl)
		for k := n - 1; k > 0; k-- {
			for i := 0; i < k; i++ {
				buf[i].x += (buf[i+1].x - buf[i].x) * t
				buf[i].y += (buf[i+1].y - buf[i].y) * t
			}
		}
		out = append(out, buf[0])
	}
	return out
}
