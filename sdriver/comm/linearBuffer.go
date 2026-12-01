package comm

// LinearBuffer 管理器
type LinearBuffer struct {
	buf    []byte
	offset int
	size   int
}

func NewLinearBuffer(size int) *LinearBuffer {
	return &LinearBuffer{
		buf:  make([]byte, size),
		size: size,
	}
}

// Reset makes the entire buffer available again. Previously returned slices
// must no longer be in use.
func (lb *LinearBuffer) Reset() {
	lb.offset = 0
}

// Get returns a writable slice, wrapping to the start when needed. length must
// not exceed the buffer size; wrapping may overwrite previously returned data.
func (lb *LinearBuffer) Get(length int) []byte {
	if lb.offset+length > lb.size {
		start := 0
		lb.offset = length
		return lb.buf[start:lb.offset]
	}
	start := lb.offset
	lb.offset += length
	return lb.buf[start:lb.offset]
}
