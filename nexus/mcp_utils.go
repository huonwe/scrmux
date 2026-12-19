package nexus

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
)

// overlayCoordinateGrid 在 JPEG 上叠加 divisions×divisions 网格与 0~1000 归一化坐标刻度。
func overlayCoordinateGrid(jpg []byte, divisions int) ([]byte, error) {
	if divisions <= 1 {
		return jpg, nil
	}
	src, err := jpeg.Decode(bytes.NewReader(jpg))
	if err != nil {
		return nil, err
	}

	bounds := src.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	draw.Draw(dst, dst.Bounds(), src, bounds.Min, draw.Src)

	lineColor := color.NRGBA{R: 255, G: 60, B: 60, A: 95}    // 半透明红线，不遮挡 UI 细节
	bgColor := color.NRGBA{R: 0, G: 0, B: 0, A: 175}         // 深色标签底框
	textColor := color.NRGBA{R: 255, G: 255, B: 255, A: 245} // 高对比白字

	const digitScale = 2 // 10x14 px，避免被 VLM 下采样糊掉

	for i := 1; i < divisions; i++ {
		val := i * 1000 / divisions
		label := fmt.Sprintf("%d", val)

		// 竖线 (X 轴)
		x := i * w / divisions
		for y := 0; y < h; y++ {
			blendPixel(dst, x, y, lineColor)
		}
		// 顶部与底部都标 X 刻度，方便上下区域快速对齐
		drawLabelBox(dst, x, 4, label, digitScale, textColor, bgColor, true, false)
		drawLabelBox(dst, x, h-4, label, digitScale, textColor, bgColor, true, true)

		// 横线 (Y 轴)
		y := i * h / divisions
		for px := 0; px < w; px++ {
			blendPixel(dst, px, y, lineColor)
		}
		// 左侧与右侧都标 Y 刻度
		drawLabelBox(dst, 4, y, label, digitScale, textColor, bgColor, false, false)
		drawLabelBoxRight(dst, w-4, y, label, digitScale, textColor, bgColor)
	}

	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 82}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func blendPixel(img *image.RGBA, x, y int, c color.NRGBA) {
	if x < 0 || y < 0 || x >= img.Bounds().Dx() || y >= img.Bounds().Dy() {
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

// 5x7 点阵数字字模 ('0'-'9')
var digitGlyphs = [10][7]uint8{
	{0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E}, // 0
	{0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E}, // 1
	{0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F}, // 2
	{0x0E, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0E}, // 3
	{0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02}, // 4
	{0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E}, // 5
	{0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E}, // 6
	{0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08}, // 7
	{0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E}, // 8
	{0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C}, // 9
}

func labelSize(text string, scale int) (int, int) {
	const pad = 3
	textW := len(text)*6*scale - scale
	textH := 7 * scale
	return textW + pad*2, textH + pad*2
}

func drawLabelBox(img *image.RGBA, x, y int, text string, scale int, fg, bg color.NRGBA, centerX, alignBottom bool) {
	bw, bh := labelSize(text, scale)
	x0, y0 := x, y
	if centerX {
		x0 -= bw / 2
	} else {
		y0 -= bh / 2
	}
	if alignBottom {
		y0 -= bh
	}
	renderLabel(img, x0, y0, bw, bh, text, scale, fg, bg)
}

func drawLabelBoxRight(img *image.RGBA, rightX, centerY int, text string, scale int, fg, bg color.NRGBA) {
	bw, bh := labelSize(text, scale)
	renderLabel(img, rightX-bw, centerY-bh/2, bw, bh, text, scale, fg, bg)
}

func renderLabel(img *image.RGBA, x0, y0, bw, bh int, text string, scale int, fg, bg color.NRGBA) {
	for dy := 0; dy < bh; dy++ {
		for dx := 0; dx < bw; dx++ {
			blendPixel(img, x0+dx, y0+dy, bg)
		}
	}
	const pad = 3
	curX := x0 + pad
	curY := y0 + pad
	for i := 0; i < len(text); i++ {
		ch := text[i]
		if ch < '0' || ch > '9' {
			curX += 6 * scale
			continue
		}
		glyph := digitGlyphs[ch-'0']
		for row := 0; row < 7; row++ {
			bits := glyph[row]
			for col := 0; col < 5; col++ {
				if bits&(1<<(4-col)) != 0 {
					for sy := 0; sy < scale; sy++ {
						for sx := 0; sx < scale; sx++ {
							blendPixel(img, curX+col*scale+sx, curY+row*scale+sy, fg)
						}
					}
				}
			}
		}
		curX += 6 * scale
	}
}
