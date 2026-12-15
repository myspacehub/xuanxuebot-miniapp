/**
 * 🔔 东方玄学 Web Audio 灵动音效引擎 (sound.js)
 * 纯算法与物理振荡器合成，无需外部音频文件，零体积、零加载延迟、跨平台兼容
 */

class SoundEngine {
    constructor() {
        this.ctx = null;
        this.muted = false; // 音效默认必须开启 (Default unmuted)
        try {
            const stored = localStorage.getItem('fortune_sound_muted');
            if (stored !== null) {
                this.muted = stored === 'true';
            } else {
                this.muted = false;
                localStorage.setItem('fortune_sound_muted', 'false');
            }
        } catch (e) {
            this.muted = false;
        }

        this.initOnFirstInteraction = this.initOnFirstInteraction.bind(this);
        
        // 绑定首次以及全局交互解锁音频上下文（满足各类移动端与 iOS WebKit / Telegram WebApp 安全策略）
        if (typeof window !== 'undefined') {
            ['click', 'touchstart', 'touchend', 'pointerdown', 'keydown'].forEach(evt => {
                window.addEventListener(evt, this.initOnFirstInteraction, { passive: true });
                document.addEventListener(evt, this.initOnFirstInteraction, { passive: true });
            });
        }
    }

    initContext() {
        if (!this.ctx) {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (AudioContext) {
                this.ctx = new AudioContext();
            }
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().catch(() => {});
        }
    }

    initOnFirstInteraction() {
        this.initContext();
    }

    toggleMute() {
        this.muted = !this.muted;
        try {
            localStorage.setItem('fortune_sound_muted', String(this.muted));
        } catch (e) {}
        if (!this.muted) {
            this.initContext();
        }
        return this.muted;
    }

    isMuted() {
        return this.muted;
    }

    /**
     * 1. 悬停/触碰微声：空灵水滴与金石微鸣
     */
    playHover() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now); // A5
        osc.frequency.exponentialRampToValueAtTime(1320, now + 0.08);

        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now);
        osc.stop(now + 0.08);
    }

    /**
     * 2. 点击确认/切换标签：清脆金石扣击音
     */
    playClick() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.1); // G5

        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now);
        osc.stop(now + 0.12);
    }

    /**
     * 3. 摇签筒：逼真竹木签棒连环撞击摩擦声
     */
    playShake() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        const bufferSize = this.ctx.sampleRate * 0.25;
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);

        // 模拟签筒摇晃白噪杂波与竹签撞击
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.05));
        }

        const noise = this.ctx.createBufferSource();
        noise.buffer = buffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(600 + Math.random() * 300, now);
        filter.Q.setValueAtTime(3.5, now);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);

        noise.start(now);

        // 伴随竹签相碰木声
        const osc = this.ctx.createOscillator();
        const oscGain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(260 + Math.random() * 80, now);
        oscGain.gain.setValueAtTime(0.15, now);
        oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

        osc.connect(oscGain);
        oscGain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.18);
    }

    /**
     * 4. 掷筊：古法木质半月块落地翻滚弹跳声（清脆连续两次弹击）
     */
    playBweiDrop(isSheng = true) {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;

        // 第一次落地撞击
        [0, 0.09, 0.17].forEach((delay, idx) => {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'triangle';
            
            const freq = 340 - idx * 40 + Math.random() * 30;
            osc.frequency.setValueAtTime(freq, now + delay);
            osc.frequency.exponentialRampToValueAtTime(freq * 0.7, now + delay + 0.08);

            const vol = (0.22 / (idx + 1));
            gain.gain.setValueAtTime(vol, now + delay);
            gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.08);

            osc.connect(gain);
            gain.connect(this.ctx.destination);

            osc.start(now + delay);
            osc.stop(now + delay + 0.08);
        });

        // 若是圣筊，则在落地停稳后叠加一声清越玉罄余音
        if (isSheng) {
            setTimeout(() => this.playQing(), 260);
        }
    }

    /**
     * 5. 圣筊 / 功德圆满：大殿玉磬鸣响（清透回荡，身心空灵）
     */
    playQing() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        const baseFreq = 880; // A5
        const partials = [1, 2.76, 5.4, 8.9]; // 模拟真实青铜罄/磬的非谐波泛音比
        const gains = [0.25, 0.1, 0.05, 0.02];

        partials.forEach((ratio, idx) => {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();

            osc.type = 'sine';
            osc.frequency.setValueAtTime(baseFreq * ratio, now);

            gain.gain.setValueAtTime(gains[idx], now);
            // 悠长回荡衰减（2.2秒）
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);

            osc.connect(gain);
            gain.connect(this.ctx.destination);

            osc.start(now);
            osc.stop(now + 2.2);
        });
    }

    /**
     * 6. 摇出灵签/神机显现：古寺宏伟玄钟铜磬神音
     */
    playBell() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        // 低频宏伟古钟基频
        const oscLow = this.ctx.createOscillator();
        const gainLow = this.ctx.createGain();
        oscLow.type = 'sine';
        oscLow.frequency.setValueAtTime(220, now); // A3
        oscLow.frequency.exponentialRampToValueAtTime(216, now + 3.0);

        gainLow.gain.setValueAtTime(0.35, now);
        gainLow.gain.exponentialRampToValueAtTime(0.0001, now + 3.0);

        oscLow.connect(gainLow);
        gainLow.connect(this.ctx.destination);
        oscLow.start(now);
        oscLow.stop(now + 3.0);

        // 华彩泛音层
        [440, 659.25, 1108.7].forEach((freq, i) => {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now);

            gain.gain.setValueAtTime(0.12 / (i + 1), now);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);

            osc.connect(gain);
            gain.connect(this.ctx.destination);
            osc.start(now);
            osc.stop(now + 2.4);
        });
    }

    /**
     * 7. AI玄机推演启动：神秘深邃的乾坤太极运转低频风动与玄音
     */
    playCosmicSweep() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(180, now);
        osc.frequency.exponentialRampToValueAtTime(587.33, now + 0.8); // D5

        gain.gain.setValueAtTime(0.01, now);
        gain.gain.linearRampToValueAtTime(0.18, now + 0.4);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now);
        osc.stop(now + 1.2);
    }

    /**
     * 8. 真实拟真签筒连绵摇晃：竹签相互撞击与筒壁交错震颤拟真音效
     */
    playRattleSequence(durationMs = 2200) {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const startTime = Date.now();
        const interval = setInterval(() => {
            if (Date.now() - startTime >= durationMs) {
                clearInterval(interval);
                return;
            }
            this.playShake();
        }, 160);
    }

    /**
     * 9. 神签升空出筒：金石鸣震与破空空灵玄音
     */
    playStickEmerge() {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;
        // 高亢灵音破空升华
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.35); // C6
        osc.frequency.exponentialRampToValueAtTime(1567.98, now + 0.7); // G6

        gain.gain.setValueAtTime(0.01, now);
        gain.gain.linearRampToValueAtTime(0.25, now + 0.2);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start(now);
        osc.stop(now + 1.1);
    }

    /**
     * 10. 易道参赞天机：持续 5 秒的五音和鸣与太极钟磬深度推演音效
     */
    playInterpretationSequence(durationMs = 5200) {
        if (this.muted) return;
        this.initContext();
        if (!this.ctx) return;

        const now = this.ctx.currentTime;

        // 1. 底层神圣低频嗡鸣（136.1Hz 宇宙欧姆音持续回荡）
        const droneOsc = this.ctx.createOscillator();
        const droneGain = this.ctx.createGain();
        droneOsc.type = 'sine';
        droneOsc.frequency.setValueAtTime(136.1, now);
        droneGain.gain.setValueAtTime(0.01, now);
        droneGain.gain.linearRampToValueAtTime(0.14, now + 0.8);
        droneGain.gain.linearRampToValueAtTime(0.12, now + 3.8);
        droneGain.gain.exponentialRampToValueAtTime(0.001, now + 5.2);
        droneOsc.connect(droneGain);
        droneGain.connect(this.ctx.destination);
        droneOsc.start(now);
        droneOsc.stop(now + 5.2);

        // 2. 依次奏响传统五音法磬（宫、商、角、徵、羽空灵金石回响）
        const notes = [
            { time: 0.1, freq: 261.63, dur: 1.8 }, // 宫 C4
            { time: 1.3, freq: 329.63, dur: 1.8 }, // 角 E4
            { time: 2.5, freq: 392.00, dur: 2.0 }, // 徵 G4
            { time: 3.7, freq: 523.25, dur: 2.2 }, // 高宫 C5
            { time: 4.6, freq: 659.25, dur: 2.5 }  // 高角 E5 灵动显化
        ];

        notes.forEach(n => {
            const hitTime = now + n.time;
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(n.freq, hitTime);

            gain.gain.setValueAtTime(0.001, hitTime);
            gain.gain.linearRampToValueAtTime(0.16, hitTime + 0.05);
            gain.gain.exponentialRampToValueAtTime(0.0001, hitTime + n.dur);

            osc.connect(gain);
            gain.connect(this.ctx.destination);
            osc.start(hitTime);
            osc.stop(hitTime + n.dur);
        });
    }
}

// 挂载全局唯一音效单例
window.Sound = new SoundEngine();
