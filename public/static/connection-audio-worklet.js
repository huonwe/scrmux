class PcmRingBufferProcessor extends AudioWorkletProcessor {
    constructor() {
        super();

        this.sampleRateHz = 48000;
        this.capacity = 9600;        // 200ms 物理容量
        this.startThreshold = 1920;  // 40ms 起播水位线（防止首帧后紧接硬件中断读空爆音）
        this.maxLatency = 4800;      // 100ms 延迟上限（网络抖动积压超过此值则快进丢弃旧帧）
        this.targetLatency = 1920;   // 40ms 快进后的目标安全水位

        this.leftBuf = new Float32Array(this.capacity);
        this.rightBuf = new Float32Array(this.capacity);

        this.writeIdx = 0;
        this.readIdx = 0;
        this.available = 0;
        this.isBuffering = true;
        this.sourcePort = null;

        this.port.onmessage = (event) => {
            const msg = event.data || {};
            if (msg.type === 'bind-port' && msg.port) {
                this.bindSourcePort(msg.port);
            } else if (msg.type === 'reset') {
                this.reset();
            }
        };
    }

    bindSourcePort(port) {
        if (this.sourcePort) {
            this.sourcePort.onmessage = null;
            this.sourcePort.close();
        }
        this.reset();
        this.sourcePort = port;
        this.sourcePort.onmessage = (event) => {
            const { left, right } = event.data || {};
            if (left) {
                this.enqueue(left, right || left);
            }
        };
    }

    reset() {
        this.writeIdx = 0;
        this.readIdx = 0;
        this.available = 0;
        this.isBuffering = true;
    }

    enqueue(left, right) {
        const len = left.length;
        if (len === 0) return;

        // 单包超过总容量时只保留尾部最新数据
        if (len >= this.capacity) {
            const offset = len - this.capacity;
            this.leftBuf.set(left.subarray(offset));
            this.rightBuf.set(right.subarray(offset));
            this.readIdx = 0;
            this.writeIdx = 0;
            this.available = this.capacity;
        } else {
            // 若写入后会溢出物理容量，先推进读指针腾出空间
            if (this.available + len > this.capacity) {
                const overflow = this.available + len - this.capacity;
                this.readIdx = (this.readIdx + overflow) % this.capacity;
                this.available -= overflow;
            }

            const firstPart = Math.min(len, this.capacity - this.writeIdx);
            this.leftBuf.set(left.subarray(0, firstPart), this.writeIdx);
            this.rightBuf.set(right.subarray(0, firstPart), this.writeIdx);

            const secondPart = len - firstPart;
            if (secondPart > 0) {
                this.leftBuf.set(left.subarray(firstPart), 0);
                this.rightBuf.set(right.subarray(firstPart), 0);
            }

            this.writeIdx = (this.writeIdx + len) % this.capacity;
            this.available += len;
        }

        // 延迟上限保护：网络突发拥塞导致积压超过 100ms 时，快进读指针将延迟拉回 40ms
        if (this.available > this.maxLatency) {
            const drop = this.available - this.targetLatency;
            this.readIdx = (this.readIdx + drop) % this.capacity;
            this.available -= drop;
        }
    }

    process(inputs, outputs) {
        const output = outputs[0];
        if (!output || output.length === 0) return true;

        const outL = output[0];
        const outR = output[1] || output[0];
        const frames = outL.length; // 浏览器固定每次回调 128 采样点

        // 1. 处于起播缓冲状态：未攒够 40ms 前输出静音
        if (this.isBuffering) {
            if (this.available < this.startThreshold) {
                outL.fill(0);
                if (outR !== outL) outR.fill(0);
                return true;
            }
            this.isBuffering = false;
        }

        // 2. 欠载（Underrun）保护：网络断流导致数据不足 128 采样点时，输出静音并重新进入缓冲水位线
        if (this.available < frames) {
            outL.fill(0);
            if (outR !== outL) outR.fill(0);
            this.isBuffering = true;
            return true;
        }

        // 3. 从环形缓冲区拷贝 128 个采样点到声卡输出缓冲
        const firstPart = Math.min(frames, this.capacity - this.readIdx);
        outL.set(this.leftBuf.subarray(this.readIdx, this.readIdx + firstPart), 0);
        if (outR !== outL) {
            outR.set(this.rightBuf.subarray(this.readIdx, this.readIdx + firstPart), 0);
        }

        const secondPart = frames - firstPart;
        if (secondPart > 0) {
            outL.set(this.leftBuf.subarray(0, secondPart), firstPart);
            if (outR !== outL) {
                outR.set(this.rightBuf.subarray(0, secondPart), firstPart);
            }
        }

        this.readIdx = (this.readIdx + frames) % this.capacity;
        this.available -= frames;

        return true;
    }
}

registerProcessor('pcm-ring-buffer-processor', PcmRingBufferProcessor);