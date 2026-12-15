/**
 * ✨ 光影粒子与微光涟漪动效引擎 (fx.js)
 * 提供点击波纹、金色灵光粒子爆开、金光扫掠与太极光晕
 */

class FXEngine {
    constructor() {
        this.canvas = null;
        this.ctx = null;
        this.particles = [];
        this.animating = false;

        // 🌌 宇宙玄幻光影引擎状态
        this.cosmicCanvas = null;
        this.cosmicCtx = null;
        this.cosmicActive = false;
        this.cosmicAnimId = null;
        this.cosmicStars = [];
        this.cosmicMeteors = [];
        this.cosmicAngle = 0;
        this.cosmicPulse = 0;

        this.initCanvas();
        this.initCosmicCanvas();
    }

    initCanvas() {
        if (typeof document === 'undefined') return;
        this.canvas = document.createElement('canvas');
        this.canvas.id = 'fx-particle-canvas';
        this.canvas.style.position = 'fixed';
        this.canvas.style.top = '0';
        this.canvas.style.left = '0';
        this.canvas.style.width = '100vw';
        this.canvas.style.height = '100vh';
        this.canvas.style.pointerEvents = 'none';
        this.canvas.style.zIndex = '10001';
        document.body.appendChild(this.canvas);

        this.ctx = this.canvas.getContext('2d');
        this.resize();
        window.addEventListener('resize', () => {
            this.resize();
            this.resizeCosmic();
        });
    }

    initCosmicCanvas() {
        if (typeof document === 'undefined') return;
        this.cosmicCanvas = document.createElement('canvas');
        this.cosmicCanvas.id = 'fx-cosmic-canvas';
        this.cosmicCanvas.style.position = 'fixed';
        this.cosmicCanvas.style.top = '0';
        this.cosmicCanvas.style.left = '0';
        this.cosmicCanvas.style.width = '100vw';
        this.cosmicCanvas.style.height = '100vh';
        this.cosmicCanvas.style.pointerEvents = 'none';
        this.cosmicCanvas.style.zIndex = '10001';
        this.cosmicCanvas.style.background = '#030214';
        this.cosmicCanvas.style.opacity = '0';
        this.cosmicCanvas.style.transition = 'opacity 0.65s cubic-bezier(0.2, 0.8, 0.2, 1)';
        document.body.appendChild(this.cosmicCanvas);

        this.cosmicCtx = this.cosmicCanvas.getContext('2d');
        this.resizeCosmic();
    }

    resizeCosmic() {
        if (!this.cosmicCanvas) return;
        this.cosmicCanvas.width = window.innerWidth;
        this.cosmicCanvas.height = window.innerHeight;
    }

    resize() {
        if (!this.canvas) return;
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }

    /**
     * 1. 任意位置点击水波/金光涟漪
     */
    createRipple(e, customColor = 'rgba(245, 158, 11, 0.6)') {
        const x = e.clientX || (e.touches && e.touches[0]?.clientX) || window.innerWidth / 2;
        const y = e.clientY || (e.touches && e.touches[0]?.clientY) || window.innerHeight / 2;

        const ripple = document.createElement('div');
        ripple.className = 'fx-click-ripple';
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        ripple.style.borderColor = customColor;
        document.body.appendChild(ripple);

        setTimeout(() => ripple.remove(), 700);
    }

    /**
     * 2. 金色仙气/八卦灵光粒子爆裂动效
     */
    burstGold(x, y, count = 28) {
        if (!this.canvas) return;
        const colors = ['#F59E0B', '#FBBF24', '#FDE68A', '#E5B25D', '#FFFFFF', '#6366F1'];

        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 2 + Math.random() * 5.5;
            this.particles.push({
                x,
                y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - 1.2,
                size: 2.5 + Math.random() * 4.5,
                color: colors[Math.floor(Math.random() * colors.length)],
                alpha: 1,
                decay: 0.015 + Math.random() * 0.025,
                shape: Math.random() > 0.4 ? 'circle' : 'star'
            });
        }

        if (!this.animating) {
            this.animating = true;
            this.render();
        }
    }

    render() {
        if (!this.ctx || !this.canvas) return;
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.08; // 微重力
            p.vx *= 0.98;
            p.alpha -= p.decay;

            if (p.alpha <= 0) {
                this.particles.splice(i, 1);
                continue;
            }

            this.ctx.save();
            this.ctx.globalAlpha = Math.max(0, p.alpha);
            this.ctx.fillStyle = p.color;
            this.ctx.shadowColor = p.color;
            this.ctx.shadowBlur = 8;

            this.ctx.beginPath();
            if (p.shape === 'star') {
                // 绘制微型四角星光芒
                const s = p.size;
                this.ctx.moveTo(p.x, p.y - s);
                this.ctx.quadraticCurveTo(p.x, p.y, p.x + s, p.y);
                this.ctx.quadraticCurveTo(p.x, p.y, p.x, p.y + s);
                this.ctx.quadraticCurveTo(p.x, p.y, p.x - s, p.y);
                this.ctx.quadraticCurveTo(p.x, p.y, p.x, p.y - s);
            } else {
                this.ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            }
            this.ctx.fill();
            this.ctx.restore();
        }

        if (this.particles.length > 0) {
            requestAnimationFrame(() => this.render());
        } else {
            this.animating = false;
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        }
    }

    /**
     * 3. 屏幕全景神圣金光闪烁（灵签出炉/解签展开瞬间）
     */
    flashHolyLight() {
        const flash = document.createElement('div');
        flash.className = 'fx-holy-flash';
        document.body.appendChild(flash);
        setTimeout(() => flash.remove(), 600);
    }

    /**
     * 4. 🌌 宇宙银河星光梦幻引擎：解签过程全屏浩瀚螺旋星系、梦幻五彩星云、周天星座神脉与流星飞瀑
     */
    startCosmicNebula() {
        if (!this.cosmicCanvas || !this.cosmicCtx) return;
        this.cosmicActive = true;
        this.cosmicCanvas.style.opacity = '1';
        this.resizeCosmic();

        const w = this.cosmicCanvas.width;
        const h = this.cosmicCanvas.height;
        const cx = w / 2;
        const cy = h / 2;
        const maxDist = Math.max(w, h) * 0.65;

        // 第一帧立即画满 100% 不透明深邃宇宙天穹，彻底遮蔽底层页面与按键
        const bgGrad = this.cosmicCtx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(w, h) * 0.75);
        bgGrad.addColorStop(0, '#0e072b');
        bgGrad.addColorStop(0.4, '#07041a');
        bgGrad.addColorStop(1, '#020108');
        this.cosmicCtx.fillStyle = bgGrad;
        this.cosmicCtx.fillRect(0, 0, w, h);

        // 1. 初始化 420 颗四臂对数螺旋星系尘埃 (真实银河旋臂动力学)
        this.spiralStars = [];
        const starPalettes = [
            '#FFFFFF', '#FEF08A', '#FDE047', '#F59E0B', // 恒星真金光辉
            '#67E8F9', '#38BDF8', '#60A5FA',             // 仙界青玄星光
            '#F472B6', '#E879F9', '#C084FC',             // 梦幻紫霓与霞光
            '#E0E7FF', '#C7D2FE'                         // 皓月银白
        ];

        for (let i = 0; i < 420; i++) {
            const arm = i % 4; // 4条主旋臂
            const armAngleOffset = arm * (Math.PI / 2);
            const t = Math.pow(Math.random(), 0.85); // 核心密度稍高
            const dist = 18 + t * maxDist;
            
            // 对数螺旋角方程: θ = armOffset + b * ln(1 + r / r0)
            const spiralAngle = armAngleOffset + 2.2 * Math.log(1 + dist / 40);
            // 垂直与径向随机星尘弥散
            const angleDispersion = (Math.random() - 0.5) * (0.35 + (dist / maxDist) * 0.45);
            const rDispersion = (Math.random() - 0.5) * (15 + (dist / maxDist) * 35);

            this.spiralStars.push({
                dist: Math.max(10, dist + rDispersion),
                angle: spiralAngle + angleDispersion,
                // 开普勒差动旋转角速度：内圈稍快，外圈舒展
                speed: 0.0028 + 0.022 / Math.sqrt(dist + 30),
                radius: 0.7 + Math.random() * 2.2 + (Math.random() < 0.08 ? 1.5 : 0),
                color: starPalettes[Math.floor(Math.random() * starPalettes.length)],
                alpha: 0.3 + Math.random() * 0.7,
                twinkleSpeed: 0.02 + Math.random() * 0.045,
                twinklePhase: Math.random() * Math.PI * 2,
                hasHalo: Math.random() < 0.15
            });
        }

        // 2. 初始化 32 颗二十八宿与北斗星脉节律节点 (连线形成周天神脉星网)
        this.constellationNodes = [];
        for (let i = 0; i < 32; i++) {
            const angle = (i / 32) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
            const dist = 60 + Math.random() * (maxDist * 0.78);
            this.constellationNodes.push({
                x: cx + Math.cos(angle) * dist,
                y: cy + Math.sin(angle) * dist,
                vx: (Math.random() - 0.5) * 0.4,
                vy: (Math.random() - 0.5) * 0.4,
                pulse: Math.random() * Math.PI * 2,
                pulseSpeed: 0.03 + Math.random() * 0.03,
                color: i % 2 === 0 ? '#FDE68A' : '#67E8F9'
            });
        }

        // 3. 梦幻五彩星云团 (5个超大柔光呼吸等离子体星云)
        this.nebulaPuffs = [
            { xRatio: 0.48, yRatio: 0.46, radius: Math.min(w, h) * 0.42, color: 'rgba(168, 85, 247, 0.28)', angleOffset: 0, speed: 0.0025 },
            { xRatio: 0.54, yRatio: 0.52, radius: Math.min(w, h) * 0.38, color: 'rgba(236, 72, 153, 0.24)', angleOffset: Math.PI * 0.6, speed: -0.002 },
            { xRatio: 0.45, yRatio: 0.55, radius: Math.min(w, h) * 0.40, color: 'rgba(6, 182, 212, 0.24)', angleOffset: Math.PI * 1.2, speed: 0.0018 },
            { xRatio: 0.50, yRatio: 0.48, radius: Math.min(w, h) * 0.32, color: 'rgba(251, 191, 36, 0.26)', angleOffset: Math.PI * 0.3, speed: 0.003 },
            { xRatio: 0.52, yRatio: 0.44, radius: Math.min(w, h) * 0.46, color: 'rgba(99, 102, 241, 0.22)', angleOffset: Math.PI * 1.7, speed: -0.0015 }
        ];

        // 4. 太极天心引力时空涟漪
        this.cosmicRipples = [
            { r: 20, maxR: 240, alpha: 0.8, speed: 1.8, color: '#FDE68A' },
            { r: 90, maxR: 260, alpha: 0.5, speed: 1.8, color: '#C084FC' }
        ];

        // 5. 流星与星尘火花
        this.cosmicMeteors = [];
        this.cosmicSparks = [];
        this.cosmicAngle = 0;
        this.cosmicPulse = 0;

        const loop = () => {
            if (!this.cosmicActive) return;
            this.renderCosmic();
            this.cosmicAnimId = requestAnimationFrame(loop);
        };
        if (this.cosmicAnimId) cancelAnimationFrame(this.cosmicAnimId);
        loop();
    }

    renderCosmic() {
        if (!this.cosmicCtx || !this.cosmicCanvas) return;
        const ctx = this.cosmicCtx;
        const w = this.cosmicCanvas.width;
        const h = this.cosmicCanvas.height;
        const cx = w / 2;
        const cy = h / 2;

        this.cosmicAngle += 0.004;
        this.cosmicPulse += 0.035;

        // 1. 深度宇宙真空底色（深邃玄冥星空，平滑消除残影并确保不透底层）
        ctx.save();
        ctx.fillStyle = 'rgba(2, 1, 10, 0.22)';
        ctx.fillRect(0, 0, w, h);

        // 2. 梦幻五彩星云云气（利用 screen 模式叠加纯净辉光）
        ctx.globalCompositeOperation = 'screen';
        for (let puff of this.nebulaPuffs) {
            const shiftX = Math.cos(this.cosmicAngle * 10 * puff.speed + puff.angleOffset) * (w * 0.08);
            const shiftY = Math.sin(this.cosmicAngle * 10 * puff.speed + puff.angleOffset) * (h * 0.08);
            const px = cx + shiftX;
            const py = cy + shiftY;
            const breath = 1 + Math.sin(this.cosmicPulse * 0.8 + puff.angleOffset) * 0.15;
            const curR = puff.radius * breath;

            const grad = ctx.createRadialGradient(px, py, 0, px, py, curR);
            grad.addColorStop(0, puff.color);
            grad.addColorStop(0.45, puff.color.replace(/[\d\.]+\)$/, '0.08)'));
            grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(px, py, curR, 0, Math.PI * 2);
            ctx.fill();
        }

        // 2.5 四臂螺旋星系梦幻旋臂气旋光轨 (每臂沿对数螺旋曲线渲染流动星云气流)
        const maxDist = Math.max(w, h) * 0.65;
        const armGlowColors = [
            'rgba(56, 189, 248, 0.18)',   // 碧水青天
            'rgba(251, 191, 36, 0.20)',   // 乾坤耀金
            'rgba(244, 114, 182, 0.18)',  // 霞光飞粉
            'rgba(192, 132, 252, 0.20)'   // 太虚紫微
        ];
        for (let arm = 0; arm < 4; arm++) {
            const baseArmAngle = arm * (Math.PI / 2) + this.cosmicAngle * 0.75;
            const armColor = armGlowColors[arm];
            for (let step = 1; step <= 24; step++) {
                const stepT = step / 24;
                const armDist = 20 + stepT * maxDist;
                const theta = baseArmAngle + 2.2 * Math.log(1 + armDist / 40);
                const armX = cx + Math.cos(theta) * armDist;
                const armY = cy + Math.sin(theta) * armDist * 0.88;
                const armRadius = 25 + stepT * 55;

                const armGrad = ctx.createRadialGradient(armX, armY, 0, armX, armY, armRadius);
                armGrad.addColorStop(0, armColor);
                armGrad.addColorStop(0.5, armColor.replace(/[\d\.]+\)$/, '0.04)'));
                armGrad.addColorStop(1, 'rgba(0,0,0,0)');

                ctx.fillStyle = armGrad;
                ctx.beginPath();
                ctx.arc(armX, armY, armRadius, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // 3. 周天二十八宿古星网与连线神脉
        for (let i = 0; i < this.constellationNodes.length; i++) {
            const node = this.constellationNodes[i];
            node.x += node.vx;
            node.y += node.vy;
            if (node.x < 0 || node.x > w) node.vx *= -1;
            if (node.y < 0 || node.y > h) node.vy *= -1;

            // 连线周围邻近星辰
            for (let j = i + 1; j < this.constellationNodes.length; j++) {
                const node2 = this.constellationNodes[j];
                const dx = node.x - node2.x;
                const dy = node.y - node2.y;
                const d = Math.sqrt(dx * dx + dy * dy);
                if (d < 110) {
                    const lineAlpha = (1 - d / 110) * 0.28;
                    ctx.strokeStyle = `rgba(253, 230, 138, ${lineAlpha})`;
                    ctx.lineWidth = 0.9;
                    ctx.beginPath();
                    ctx.moveTo(node.x, node.y);
                    ctx.lineTo(node2.x, node2.y);
                    ctx.stroke();
                }
            }

            // 节点光辉与十字星芒
            node.pulse += node.pulseSpeed;
            const nodeTwinkle = (Math.sin(node.pulse) + 1) / 2;
            const nodeAlpha = 0.5 + nodeTwinkle * 0.5;

            ctx.fillStyle = node.color;
            ctx.globalAlpha = nodeAlpha;
            ctx.beginPath();
            ctx.arc(node.x, node.y, 2.2 + nodeTwinkle * 1.5, 0, Math.PI * 2);
            ctx.fill();

            // 核心高亮十字星芒
            ctx.strokeStyle = node.color;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            const spike = 5 + nodeTwinkle * 6;
            ctx.moveTo(node.x - spike, node.y);
            ctx.lineTo(node.x + spike, node.y);
            ctx.moveTo(node.x, node.y - spike);
            ctx.lineTo(node.x, node.y + spike);
            ctx.stroke();
        }

        // 4. 四臂对数螺旋星系尘埃（浩瀚真实银河）
        for (let star of this.spiralStars) {
            star.angle += star.speed;
            const sx = cx + Math.cos(star.angle) * star.dist;
            const sy = cy + Math.sin(star.angle) * star.dist * 0.88; // 呈现微仰角椭圆三维透视感

            const twinkle = (Math.sin(this.cosmicPulse * star.twinkleSpeed * 30 + star.twinklePhase) + 1) / 2;
            const alpha = star.alpha * (0.35 + twinkle * 0.65);

            ctx.fillStyle = star.color;
            ctx.globalAlpha = Math.min(1, Math.max(0, alpha));
            ctx.beginPath();
            ctx.arc(sx, sy, star.radius * (0.85 + twinkle * 0.35), 0, Math.PI * 2);
            ctx.fill();

            if (star.hasHalo && twinkle > 0.6) {
                ctx.fillStyle = star.color;
                ctx.globalAlpha = (twinkle - 0.6) * 0.5;
                ctx.beginPath();
                ctx.arc(sx, sy, star.radius * 3.2, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // 5. 太极引力时空涟漪 (由中心向浩瀚星海扩散)
        if (this.cosmicPulse % 2.5 < 0.05 && this.cosmicRipples.length < 5) {
            this.cosmicRipples.push({
                r: 10,
                maxR: Math.min(w, h) * 0.48,
                alpha: 0.85,
                speed: 2.2,
                color: Math.random() > 0.5 ? '#FDE68A' : '#C084FC'
            });
        }
        for (let i = this.cosmicRipples.length - 1; i >= 0; i--) {
            const rip = this.cosmicRipples[i];
            rip.r += rip.speed;
            rip.alpha = (1 - rip.r / rip.maxR) * 0.75;
            if (rip.r >= rip.maxR || rip.alpha <= 0) {
                this.cosmicRipples.splice(i, 1);
                continue;
            }
            ctx.strokeStyle = rip.color;
            ctx.globalAlpha = rip.alpha;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(cx, cy, rip.r, 0, Math.PI * 2);
            ctx.stroke();
        }

        // 6. 银河核心极光与乾坤八方神光
        const coreR = Math.min(w, h) * 0.35;
        const coreGrad = ctx.createRadialGradient(cx, cy, 5, cx, cy, coreR);
        coreGrad.addColorStop(0, 'rgba(254, 240, 138, 0.65)');
        coreGrad.addColorStop(0.2, 'rgba(245, 158, 11, 0.35)');
        coreGrad.addColorStop(0.55, 'rgba(168, 85, 247, 0.22)');
        coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
        ctx.fill();

        // 八卦乾坤八极神圣光芒射线
        ctx.lineWidth = 1.6;
        for (let i = 0; i < 8; i++) {
            const rayAngle = (i * Math.PI / 4) + this.cosmicAngle * 0.4;
            const rayLen = Math.max(w, h) * 0.6;
            const rayGrad = ctx.createLinearGradient(cx, cy, cx + Math.cos(rayAngle) * rayLen, cy + Math.sin(rayAngle) * rayLen);
            rayGrad.addColorStop(0, 'rgba(254, 240, 138, 0.38)');
            rayGrad.addColorStop(0.4, 'rgba(168, 85, 247, 0.18)');
            rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

            ctx.strokeStyle = rayGrad;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + Math.cos(rayAngle) * rayLen, cy + Math.sin(rayAngle) * rayLen);
            ctx.stroke();
        }

        // 7. 灵光流星飞瀑与星尘火花
        if (Math.random() < 0.12 && this.cosmicMeteors.length < 6) {
            const meteorAngle = Math.PI / 4 + (Math.random() - 0.5) * 0.25;
            this.cosmicMeteors.push({
                x: Math.random() * w * 0.9,
                y: Math.random() * h * 0.25,
                length: 70 + Math.random() * 110,
                speed: 15 + Math.random() * 12,
                angle: meteorAngle,
                alpha: 1,
                width: 1.5 + Math.random() * 2,
                color: Math.random() > 0.4 ? '#FEF08A' : '#67E8F9'
            });
        }

        for (let i = this.cosmicMeteors.length - 1; i >= 0; i--) {
            const m = this.cosmicMeteors[i];
            m.x += Math.cos(m.angle) * m.speed;
            m.y += Math.sin(m.angle) * m.speed;
            m.alpha -= 0.022;

            if (m.alpha <= 0 || m.x > w + 150 || m.y > h + 150) {
                this.cosmicMeteors.splice(i, 1);
                continue;
            }

            // 流星拖尾渐变线
            const tailX = m.x - Math.cos(m.angle) * m.length;
            const tailY = m.y - Math.sin(m.angle) * m.length;
            const mGrad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
            mGrad.addColorStop(0, m.color);
            mGrad.addColorStop(1, 'rgba(0,0,0,0)');

            ctx.strokeStyle = mGrad;
            ctx.globalAlpha = m.alpha;
            ctx.lineWidth = m.width;
            ctx.beginPath();
            ctx.moveTo(m.x, m.y);
            ctx.lineTo(tailX, tailY);
            ctx.stroke();

            // 头部明亮火星
            ctx.fillStyle = '#FFFFFF';
            ctx.beginPath();
            ctx.arc(m.x, m.y, m.width * 1.2, 0, Math.PI * 2);
            ctx.fill();
        }

        ctx.restore();
    }

    /**
     * 停止宇宙玄幻光影，平滑淡出
     */
    stopCosmicNebula() {
        if (!this.cosmicCanvas) return;
        this.cosmicCanvas.style.opacity = '0';
        setTimeout(() => {
            this.cosmicActive = false;
            if (this.cosmicAnimId) cancelAnimationFrame(this.cosmicAnimId);
            if (this.cosmicCtx) this.cosmicCtx.clearRect(0, 0, this.cosmicCanvas.width, this.cosmicCanvas.height);
        }, 650);
    }
}

window.FX = new FXEngine();
