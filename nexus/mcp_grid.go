package nexus

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
)

var (
	gridMajorOutline = color.NRGBA{R: 0, G: 0, B: 0, A: 89}        // rgba(0, 0, 0, 0.35)
	gridMajorCore    = color.NRGBA{R: 56, G: 189, B: 248, A: 153}  // rgba(56, 189, 248, 0.60)
	gridMinorOutline = color.NRGBA{R: 0, G: 0, B: 0, A: 51}        // rgba(0, 0, 0, 0.20)
	gridMinorCore    = color.NRGBA{R: 255, G: 255, B: 255, A: 82}  // rgba(255, 255, 255, 0.32)
	gridBadgeBg      = color.NRGBA{R: 15, G: 23, B: 42, A: 173}    // rgba(15, 23, 42, 0.68)
	gridBadgeFg      = color.NRGBA{R: 248, G: 250, B: 252, A: 255} // #f8fafc
)

// overlayCoordinateGrid 在 JPEG 上叠加 0-1000 归一化双色网格与坐标刻度。
func overlayCoordinateGrid(jpg []byte) ([]byte, error) {
	src, err := jpeg.Decode(bytes.NewReader(jpg))
	if err != nil {
		return nil, err
	}

	bounds := src.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(dst, dst.Bounds(), src, bounds.Min, draw.Src)

	// 1. 内部网格线（每 50 单位次虚线，每 100 单位主实线）
	for v := 50; v < 1000; v += 50 {
		isMajor := v%100 == 0
		px := (v*w + 500) / 1000
		py := (v*h + 500) / 1000
		drawContrastVLine(dst, px, h, isMajor)
		drawContrastHLine(dst, py, w, isMajor)
	}

	const labelScale = 2 // 10x14px 点阵字，抗 VLM 视觉下采样和 JPEG 压缩

	// 2. 顶部内侧 X 轴刻度标签（100..900）
	for x := 100; x <= 900; x += 100 {
		label := fmt.Sprintf("%d", x)
		bw, _ := badgeSize(label, labelScale)
		px := (x*w + 500) / 1000
		boxX := clampInt(px-bw/2, 2, w-bw-2)
		drawInnerBadge(dst, boxX, 2, label, labelScale)
	}

	// 3. 左侧内侧 Y 轴刻度标签（100..900）
	for y := 100; y <= 900; y += 100 {
		label := fmt.Sprintf("%d", y)
		_, bh := badgeSize(label, labelScale)
		py := (y*h + 500) / 1000
		boxY := clampInt(py-bh/2, 2, h-bh-2)
		drawInnerBadge(dst, 2, boxY, label, labelScale)
	}

	// 4. 中部主交叉点（200/400/600/800）坐标提示，方便屏幕中央直接读数
	for y := 200; y <= 800; y += 200 {
		py := (y*h + 500) / 1000
		for x := 200; x <= 800; x += 200 {
			label := fmt.Sprintf("%d,%d", x, y)
			bw, bh := badgeSize(label, labelScale)
			px := (x*w + 500) / 1000
			boxX := clampInt(px+3, 2, w-bw-2)
			boxY := clampInt(py+3, 2, h-bh-2)
			drawInnerBadge(dst, boxX, boxY, label, labelScale)
		}
	}

	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 84}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func drawContrastVLine(img *image.RGBA, x, h int, isMajor bool) {
	outline, core := gridMinorOutline, gridMinorCore
	if isMajor {
		outline, core = gridMajorOutline, gridMajorCore
	}
	for y := 0; y < h; y++ {
		if !isMajor && (y/4)%2 == 1 {
			continue
		}
		if isMajor {
			blendPixel(img, x-1, y, outline)
			blendPixel(img, x, y, outline)
			blendPixel(img, x+1, y, outline)
		} else {
			blendPixel(img, x, y, outline)
			blendPixel(img, x+1, y, outline)
		}
		blendPixel(img, x, y, core)
	}
}

func drawContrastHLine(img *image.RGBA, y, w int, isMajor bool) {
	outline, core := gridMinorOutline, gridMinorCore
	if isMajor {
		outline, core = gridMajorOutline, gridMajorCore
	}
	for x := 0; x < w; x++ {
		if !isMajor && (x/4)%2 == 1 {
			continue
		}
		if isMajor {
			blendPixel(img, x, y-1, outline)
			blendPixel(img, x, y, outline)
			blendPixel(img, x, y+1, outline)
		} else {
			blendPixel(img, x, y, outline)
			blendPixel(img, x, y+1, outline)
		}
		blendPixel(img, x, y, core)
	}
}

func blendPixel(img *image.RGBA, x, y int, c color.NRGBA) {
	if x < 0 || y < 0 || x >= img.Rect.Dx() || y >= img.Rect.Dy() {
		return
	}
	off := img.PixOffset(x, y)
	a := uint32(c.A)
	inv := 255 - a
	img.Pix[off+0] = uint8((uint32(c.R)*a + uint32(img.Pix[off+0])*inv) / 255)
	img.Pix[off+1] = uint8((uint32(c.G)*a + uint32(img.Pix[off+1])*inv) / 255)
	img.Pix[off+2] = uint8((uint32(c.B)*a + uint32(img.Pix[off+2])*inv) / 255)
	img.Pix[off+3] = 255
}

type bitmapGlyph struct {
	width int
	rows  [7]uint8
}

// 5x7 点阵字模（'0'-'9' 与 ','）
var gridGlyphs = map[byte]bitmapGlyph{
	'0': {width: 5, rows: [7]uint8{0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E}},
	'1': {width: 5, rows: [7]uint8{0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E}},
	'2': {width: 5, rows: [7]uint8{0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F}},
	'3': {width: 5, rows: [7]uint8{0x0E, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0E}},
	'4': {width: 5, rows: [7]uint8{0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02}},
	'5': {width: 5, rows: [7]uint8{0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E}},
	'6': {width: 5, rows: [7]uint8{0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E}},
	'7': {width: 5, rows: [7]uint8{0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08}},
	'8': {width: 5, rows: [7]uint8{0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E}},
	'9': {width: 5, rows: [7]uint8{0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C}},
	',': {width: 3, rows: [7]uint8{0x00, 0x00, 0x00, 0x00, 0x03, 0x03, 0x06}},
}

const (
	badgePadX = 4
	badgePadY = 2
	charGap   = 2
)

func badgeSize(label string, scale int) (int, int) {
	textW := 0
	for i := 0; i < len(label); i++ {
		if i > 0 {
			textW += charGap
		}
		if g, ok := gridGlyphs[label[i]]; ok {
			textW += g.width * scale
		} else {
			textW += 3 * scale
		}
	}
	return textW + badgePadX*2, 7*scale + badgePadY*2
}

func drawInnerBadge(img *image.RGBA, boxX, boxY int, label string, scale int) {
	bw, bh := badgeSize(label, scale)
	for dy := 0; dy < bh; dy++ {
		for dx := 0; dx < bw; dx++ {
			blendPixel(img, boxX+dx, boxY+dy, gridBadgeBg)
		}
	}

	curX := boxX + badgePadX
	curY := boxY + badgePadY
	for i := 0; i < len(label); i++ {
		if i > 0 {
			curX += charGap
		}
		g, ok := gridGlyphs[label[i]]
		if !ok {
			curX += 3 * scale
			continue
		}
		for row := 0; row < 7; row++ {
			bits := g.rows[row]
			for col := 0; col < g.width; col++ {
				if bits&(1<<(g.width-1-col)) != 0 {
					for sy := 0; sy < scale; sy++ {
						for sx := 0; sx < scale; sx++ {
							blendPixel(img, curX+col*scale+sx, curY+row*scale+sy, gridBadgeFg)
						}
					}
				}
			}
		}
		curX += g.width * scale
	}
}

func clampInt(v, lo, hi int) int {
	if hi < lo {
		return lo
	}
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
