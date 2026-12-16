/**
 * ☯️ 东方玄学 2.0 - 赛博新国潮·琉璃玄金
 * 八卦星轨圆环围绕 · 动效控制 · 用户权限 · Telegram Stars · 全功能管理员后台
 */

(function() {
    'use strict';

    let tg = window.Telegram?.WebApp;

    const AppState = {
        currentFortune: null,
        currentFortuneType: null,
        currentFortuneTypeName: '',
        isDrawing: false,
        userTimes: 3,
        userMaxTimes: 3,
        userPoints: 0,
        userRole: 'user',
        isAdmin: false,
        isPro: false,
        proExpireAt: null,
        userId: null,
        userQuestion: '',
        bweiResult: null,
        fortuneTypes: [],
        currentView: 'ring', // 'ring' | 'grid'
        config: null,
        adminToken: localStorage.getItem('ai_chouqian_admin_token') || localStorage.getItem('agy_admin_token') || '',
        adminPassword: localStorage.getItem('ai_chouqian_admin_pwd') || localStorage.getItem('agy_admin_pwd') || '',
        pendingProType: null,
        usePointsForCurrentDraw: false
    };

    const API_BASE = '';

    const CANONICAL_FORTUNE_TYPES = [
        { id: 'guanyin', name: '观音灵签', icon: '🙏', defaultPro: false, aliases: ['guanyin', '观音灵签'] },
        { id: 'guandi', name: '关帝灵签', icon: '⚔️', defaultPro: false, aliases: ['guandi', '关帝灵签'] },
        { id: '月老', name: '月老灵签', icon: '💕', defaultPro: false, aliases: ['月老', 'yuelao', '月老灵签'] },
        { id: '土地公', name: '土地公灵签', icon: '🏠', defaultPro: false, aliases: ['土地公', 'tudi', 'tudigong', '土地公灵签'] },
        { id: '黄大仙', name: '黄大仙灵签', icon: '✨', defaultPro: false, aliases: ['黄大仙', 'huangdaxian', '黄大仙灵签'] },
        { id: 'wenchang', name: '文昌签', icon: '📚', defaultPro: true, aliases: ['wenchang', '文昌', '文昌帝君签'] },
        { id: 'caishen', name: '财神签', icon: '💰', defaultPro: true, aliases: ['caishen', '财神', '正财神签', '五路财神签'] },
        { id: 'taisui', name: '太岁签', icon: '🐰', defaultPro: true, aliases: ['taisui', '太岁', '值年太岁签', '本命太岁签'] }
    ];

    function getTelegramUser() {
        try {
            const tw = window.Telegram?.WebApp || tg;
            if (tw && tw.initDataUnsafe && tw.initDataUnsafe.user) {
                sessionStorage.setItem('ai_chouqian_tg_user', JSON.stringify(tw.initDataUnsafe.user));
                return tw.initDataUnsafe.user;
            }
            if (tw && tw.initData) {
                const params = new URLSearchParams(tw.initData);
                const userRaw = params.get('user');
                if (userRaw) {
                    const parsed = JSON.parse(userRaw);
                    sessionStorage.setItem('ai_chouqian_tg_user', JSON.stringify(parsed));
                    return parsed;
                }
            }
        } catch (e) {}
        try {
            const hash = window.location.hash || '';
            const search = window.location.search || '';
            const queryStr = hash.includes('tgWebAppData=') 
                ? decodeURIComponent(hash.substring(hash.indexOf('tgWebAppData=') + 14).split('&')[0])
                : (search.includes('tgWebAppData=') ? decodeURIComponent(search.substring(search.indexOf('tgWebAppData=') + 14).split('&')[0]) : search);
            if (queryStr) {
                const params = new URLSearchParams(queryStr);
                const userRaw = params.get('user');
                if (userRaw) {
                    const parsed = JSON.parse(userRaw);
                    sessionStorage.setItem('ai_chouqian_tg_user', JSON.stringify(parsed));
                    return parsed;
                }
            }
        } catch (e) {}
        try {
            const cached = sessionStorage.getItem('ai_chouqian_tg_user');
            if (cached) return JSON.parse(cached);
        } catch (e) {}
        return null;
    }

    // 全局防穿透兼容：避免 iOS WebKit / 旧版客户端访问 tgUser 时报 "Can't find variable: tgUser"
    try {
        if (typeof window.tgUser === 'undefined') {
            Object.defineProperty(window, 'tgUser', {
                get() { return getTelegramUser(); },
                set(v) {},
                configurable: true
            });
        }
    } catch (e) {}

    function getUserId() {
        const tgUser = getTelegramUser();
        if (tgUser && tgUser.id) {
            AppState.userId = 'tg_' + tgUser.id;
            return AppState.userId;
        }
        if (AppState.userId && AppState.userId.startsWith('tg_')) {
            return AppState.userId;
        }
        let localId = localStorage.getItem('ai_chouqian_uid');
        if (!localId) {
            localId = 'user_' + Math.random().toString(36).substring(2, 10);
            localStorage.setItem('ai_chouqian_uid', localId);
        }
        AppState.userId = localId;
        return AppState.userId;
    }

    function updateQuotaDisplay() {
        const remainingEl = document.getElementById('user-remaining-times');
        const pointsEl = document.getElementById('user-points');
        const proBadge = document.getElementById('user-pro-badge');
        const adminBtn = document.getElementById('admin-float-btn');
        const adminLoginTrigger = document.getElementById('admin-login-trigger');

        if (remainingEl) remainingEl.textContent = AppState.userTimes;
        if (pointsEl) pointsEl.textContent = AppState.userPoints;

        // 管理员判定：经由服务端白名单确认的管理员
        const isVerifiedAdmin = !!AppState.isAdmin || AppState.userRole === 'admin';

        if (proBadge) {
            if (isVerifiedAdmin) {
                proBadge.textContent = 'ADMIN';
                proBadge.className = 'status-badge admin';
                proBadge.style.display = 'inline-block';
            } else if (AppState.isPro) {
                proBadge.textContent = 'PRO 尊享';
                proBadge.className = 'status-badge pro';
                proBadge.style.display = 'inline-block';
            } else {
                proBadge.textContent = '普通居士';
                proBadge.className = 'status-badge free';
                proBadge.style.display = 'inline-block';
            }
        }

        // 管理后台入口（针对指定 Telegram ID 管理员全景展示顶栏快捷管理按键、悬浮球与底栏入口）
        const adminQuickBtn = document.getElementById('admin-quick-btn');
        if (adminQuickBtn) {
            adminQuickBtn.style.setProperty('display', isVerifiedAdmin ? 'inline-flex' : 'none', 'important');
        }
        if (adminLoginTrigger) {
            adminLoginTrigger.style.setProperty('display', isVerifiedAdmin ? 'inline-block' : 'none', 'important');
        }
        if (adminBtn) {
            adminBtn.style.setProperty('display', isVerifiedAdmin ? 'flex' : 'none', 'important');
        }
    }

    const API = {
        async getConfig() {
            try {
                const res = await fetch(`${API_BASE}/api/config`);
                const data = await res.json();
                if (data.success) {
                    AppState.config = data;
                    return data;
                }
            } catch (e) {
                console.warn('获取配置失败:', e);
            }
            return null;
        },

        async getFortuneTypes() {
            try {
                const response = await fetch(`${API_BASE}/api/fortune-types`);
                return await response.json();
            } catch (error) {
                console.error('获取签种失败:', error);
                return [];
            }
        },

        async getUserProfile() {
            try {
                const userId = getUserId();
                const tgUser = getTelegramUser();
                const res = await fetch(`${API_BASE}/api/user/${userId}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ tgUser })
                });
                const data = await res.json();
                if (data.success && data.user) {
                    const u = data.user;
                    AppState.userTimes = u.times !== undefined ? u.times : 3;
                    AppState.userPoints = u.points || 0;
                    if (u.isAdmin || u.role === 'admin') {
                        AppState.isAdmin = true;
                        AppState.userRole = 'admin';
                        AppState.isPro = true;
                    } else {
                        AppState.isAdmin = false;
                        AppState.userRole = u.role || 'user';
                        AppState.isPro = !!u.isPro;
                        // 清除非白名单用户的本地管理员凭证
                        AppState.adminToken = '';
                        AppState.adminPassword = '';
                        localStorage.removeItem('ai_chouqian_admin_token');
                        localStorage.removeItem('agy_admin_token');
                        localStorage.removeItem('ai_chouqian_admin_pwd');
                        localStorage.removeItem('agy_admin_pwd');
                    }
                    AppState.proExpireAt = u.proExpireAt;
                    updateQuotaDisplay();
                    return u;
                }
            } catch (e) {
                console.error('获取用户信息失败:', e);
            }
            return null;
        },

        async drawFortune(type, usePoints = false) {
            try {
                const userId = getUserId();
                const response = await fetch(`${API_BASE}/api/user/${userId}/draw`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ type, usePoints })
                });
                return await response.json();
            } catch (error) {
                console.error('抽签扣费请求失败:', error);
                return null;
            }
        },

        async fetchFortuneStick(type) {
            try {
                const response = await fetch(`${API_BASE}/api/draw/${encodeURIComponent(type)}`);
                return await response.json();
            } catch (error) {
                console.error('抽取签文失败:', error);
                return null;
            }
        },

        async bwaBwei() {
            try {
                const response = await fetch(`${API_BASE}/api/bwa-bwei`, { method: 'POST' });
                return await response.json();
            } catch (error) {
                return {
                    success: true,
                    result: '圣筊',
                    description: '一阴一阳，神灵允准。',
                    isGranted: true
                };
            }
        },

        async interpretFortune(fortune, userQuestion = '') {
            try {
                const response = await fetch(`${API_BASE}/api/interpret`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ fortune, userQuestion })
                });
                return await response.json();
            } catch (error) {
                return null;
            }
        },

        // Telegram Stars 支付相关
        async createStarsInvoice(packageId) {
            try {
                const userId = getUserId();
                const tgUser = getTelegramUser();
                const userName = tgUser?.first_name || tgUser?.username || AppState.userProfile?.nickname || userId;
                const res = await fetch(`${API_BASE}/api/stars/create-invoice`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ packageId, userId, userName })
                });
                return await res.json();
            } catch (e) {
                return { success: false, error: e.message };
            }
        },

        async confirmStarsPayment(packageId, orderId, telegramPaymentChargeId = null) {
            try {
                const userId = getUserId();
                const res = await fetch(`${API_BASE}/api/stars/confirm-payment`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ packageId, orderId, userId, telegramPaymentChargeId })
                });
                return await res.json();
            } catch (e) {
                return { success: false, error: e.message };
            }
        },

        async simulateStarsPay(packageId, orderId = null) {
            try {
                const userId = getUserId();
                const res = await fetch(`${API_BASE}/api/stars/simulate-pay`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ packageId, orderId, userId })
                });
                return await res.json();
            } catch (e) {
                return { success: false, error: e.message };
            }
        },

        // 安全请求头字符清洗，严禁非 ASCII / 控制字符直接放入 HTTP 请求头引发 WebKit 抛出 "The string did not match the expected pattern."
        cleanHeaderValue(val) {
            if (!val) return '';
            const str = String(val).trim();
            // 移除非 ASCII 字符（> 127）与不可见控制字符，严格保留标准 ASCII 字符（\x20-\x7E），杜绝 encodeURIComponent 破坏合法标点（如 application/json 变成 application%2Fjson 导致 415 错误）
            return str.replace(/[^\x20-\x7E]/g, '');
        },

        // 管理员 API 鉴权头构建
        getAdminHeaders() {
            const token = (AppState.adminToken || localStorage.getItem('ai_chouqian_admin_token') || localStorage.getItem('agy_admin_token') || '').trim();
            const adminPwd = (AppState.adminPassword || localStorage.getItem('ai_chouqian_admin_pwd') || localStorage.getItem('agy_admin_pwd') || '').trim();
            const tgUser = getTelegramUser();
            const headers = { 'Content-Type': 'application/json' };
            if (token) {
                const safeToken = this.cleanHeaderValue(token);
                if (safeToken) {
                    headers['Authorization'] = `Bearer ${safeToken}`;
                    headers['X-Admin-Token'] = safeToken;
                }
            }
            if (adminPwd) {
                const safePwd = this.cleanHeaderValue(adminPwd);
                if (safePwd) {
                    headers['X-Admin-Password'] = safePwd;
                }
            }
            if (tgUser && tgUser.id != null) {
                const safeTgId = this.cleanHeaderValue(String(tgUser.id).trim());
                if (safeTgId) {
                    headers['X-TG-User-Id'] = safeTgId;
                }
            }
            return headers;
        },

        async _safeFetchJson(url, options = {}) {
            // 安全清洗所有的 HTTP headers，确保不包含非 ASCII 或非法控制字符，同时保证 Content-Type 始终为 application/json
            if (options.headers && typeof options.headers === 'object') {
                const sanitized = {};
                for (const [k, v] of Object.entries(options.headers)) {
                    if (v !== undefined && v !== null && v !== '') {
                        const safeKey = String(k).replace(/[^a-zA-Z0-9\-_]/g, '');
                        if (!safeKey) continue;
                        if (safeKey.toLowerCase() === 'content-type') {
                            sanitized['Content-Type'] = 'application/json';
                        } else {
                            const safeVal = this.cleanHeaderValue(v);
                            if (safeVal) {
                                sanitized[safeKey] = safeVal;
                            }
                        }
                    }
                }
                options.headers = sanitized;
            }

            try {
                const res = await fetch(url, options);
                const text = await res.text();
                let json;
                try {
                    json = JSON.parse(text);
                } catch (parseErr) {
                    return { success: false, error: text.slice(0, 150) || `服务器异常 (${res.status})` };
                }
                return json;
            } catch (e) {
                // 针对 Safari/WebKit 特有的 "The string did not match the expected pattern." 错误，提供安全降级重试
                if (e && e.message && e.message.includes('pattern')) {
                    try {
                        const fallbackHeaders = { 'Content-Type': 'application/json' };
                        const res = await fetch(url, { ...options, headers: fallbackHeaders });
                        const text = await res.text();
                        return JSON.parse(text);
                    } catch (retryErr) {}
                }
                return { success: false, error: e.message || '网络请求异常' };
            }
        },

        async fetchAdminOrders() {
            return await this._safeFetchJson(`${API_BASE}/api/admin/orders`, {
                headers: this.getAdminHeaders()
            });
        },

        // 管理员登录
        async adminLogin(password) {
            const tgUser = getTelegramUser();
            return await this._safeFetchJson(`${API_BASE}/api/admin/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    password: String(password || '').trim(),
                    tgUserId: tgUser?.id ? String(tgUser.id) : ''
                })
            });
        },

        async getAdminData() {
            return await this._safeFetchJson(`${API_BASE}/api/admin/data`, {
                headers: this.getAdminHeaders()
            });
        },

        async consumeService(serviceId) {
            const userId = getUserId();
            return await this._safeFetchJson(`${API_BASE}/api/user/${userId}/service/consume`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ serviceId })
            });
        },

        async updateAdminUser(targetUserId, updateFields) {
            return await this._safeFetchJson(`${API_BASE}/api/admin/user/update`, {
                method: 'POST',
                headers: this.getAdminHeaders(),
                body: JSON.stringify({
                    userId: targetUserId,
                    updates: updateFields,
                    targetUserId,
                    updateFields
                })
            });
        },

        async deleteAdminUser(targetUserId, force = false) {
            return await this._safeFetchJson(`${API_BASE}/api/admin/user/delete`, {
                method: 'POST',
                headers: this.getAdminHeaders(),
                body: JSON.stringify({ userId: targetUserId, targetUserId, force: !!force })
            });
        },

        async batchDeleteAdminUsers(userIds) {
            return await this._safeFetchJson(`${API_BASE}/api/admin/users/batch-delete`, {
                method: 'POST',
                headers: this.getAdminHeaders(),
                body: JSON.stringify({ userIds })
            });
        },

        async resetAdminUsers(confirmText) {
            return await this._safeFetchJson(`${API_BASE}/api/admin/users/reset`, {
                method: 'POST',
                headers: this.getAdminHeaders(),
                body: JSON.stringify({ confirmText })
            });
        },

        async resetAdminOrders(confirmText) {
            return await this._safeFetchJson(`${API_BASE}/api/admin/orders/reset`, {
                method: 'POST',
                headers: this.getAdminHeaders(),
                body: JSON.stringify({ confirmText })
            });
        },

        async updateAdminConfig(newConfig) {
            return await this._safeFetchJson(`${API_BASE}/api/admin/config/update`, {
                method: 'POST',
                headers: this.getAdminHeaders(),
                body: JSON.stringify(newConfig)
            });
        }
    };

    function initTelegram() {
        if (tg) {
            tg.ready();
            tg.expand();
            if (tg.enableClosingConfirmation) tg.enableClosingConfirmation();
            
            const hideSplash = () => {
                document.querySelectorAll('tg-splash-screen, [class*="splash"], [id*="splash"]').forEach(el => {
                    el.style.cssText = 'display: none !important; visibility: hidden !important; opacity: 0 !important;';
                });
            };
            hideSplash();
            setTimeout(hideSplash, 100);
            setTimeout(hideSplash, 500);
        }
        document.body.style.visibility = 'visible';
    }

    const UI = {
        showLoading(text = '诚心感应中...') {
            const overlay = document.getElementById('loading-overlay');
            const textEl = document.getElementById('loading-text');
            if (textEl) textEl.textContent = text;
            if (overlay) overlay.classList.add('active');
        },

        hideLoading() {
            const overlay = document.getElementById('loading-overlay');
            if (overlay) overlay.classList.remove('active');
        },

        showToast(message, duration = 2400) {
            const toast = document.createElement('div');
            toast.className = 'toast-message';
            toast.textContent = message;
            toast.style.cssText = `
                position: fixed;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%);
                background: rgba(15, 23, 42, 0.94);
                border: 1px solid #F59E0B;
                color: #F8FAFC;
                padding: 13px 22px;
                border-radius: 12px;
                z-index: 99999;
                font-size: 14.5px;
                box-shadow: 0 10px 30px rgba(0,0,0,0.6);
                text-align: center;
                max-width: 82%;
                pointer-events: none;
            `;
            document.body.appendChild(toast);
            
            setTimeout(() => {
                toast.style.opacity = '0';
                toast.style.transition = 'opacity 0.35s ease';
                setTimeout(() => toast.remove(), 350);
            }, duration);
        },

        // 🪙 核心业务闭环：所有需要扣除积分的项目都需要先提醒用户、用户点击确认后才进行下一步
        confirmPointsDeduction({ title = '功德消耗确认', actionName = '求签请示', cost = 10, currentPoints = null, desc = '' }) {
            return new Promise((resolve) => {
                const modal = document.getElementById('points-confirm-modal');
                if (!modal) {
                    resolve(true);
                    return;
                }
                const modalTitle = document.getElementById('points-confirm-modal-title');
                const actionTitle = document.getElementById('points-confirm-action-title');
                const costEl = document.getElementById('points-confirm-cost');
                const currentEl = document.getElementById('points-confirm-current');
                const afterEl = document.getElementById('points-confirm-after');
                const descEl = document.getElementById('points-confirm-desc');
                const cancelBtn = document.getElementById('points-confirm-cancel-btn');
                const okBtn = document.getElementById('points-confirm-ok-btn');
                const closeBtn = document.getElementById('points-confirm-close');

                const curPts = currentPoints !== null ? currentPoints : (AppState.userPoints || 0);
                const afterPts = Math.max(0, curPts - cost);

                if (modalTitle) modalTitle.textContent = `🪙 ${title}`;
                if (actionTitle) actionTitle.textContent = actionName;
                if (costEl) costEl.textContent = `-${cost} 积分`;
                if (currentEl) currentEl.textContent = curPts;
                if (afterEl) afterEl.textContent = afterPts;
                if (descEl) descEl.textContent = desc || `本次操作需要消耗 ${cost} 点功德积分，扣除后剩余 ${afterPts} 积分，是否确认继续？`;

                let resolved = false;
                const cleanup = () => {
                    modal.classList.add('hidden');
                    cancelBtn?.removeEventListener('click', onCancel);
                    okBtn?.removeEventListener('click', onOk);
                    closeBtn?.removeEventListener('click', onCancel);
                };

                const onCancel = (e) => {
                    if (e) e.preventDefault();
                    if (resolved) return;
                    resolved = true;
                    cleanup();
                    resolve(false);
                };

                const onOk = (e) => {
                    if (e) e.preventDefault();
                    if (resolved) return;
                    resolved = true;
                    cleanup();
                    if (window.Sound) window.Sound.playClick();
                    resolve(true);
                };

                cancelBtn?.addEventListener('click', onCancel);
                okBtn?.addEventListener('click', onOk);
                closeBtn?.addEventListener('click', onCancel);

                modal.classList.remove('hidden');
            });
        },

        showScreen(screenId) {
            document.querySelectorAll('.screen').forEach(screen => {
                screen.classList.remove('active');
            });
            const target = document.getElementById(screenId);
            if (target) {
                target.classList.add('active');
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
            if (screenId === 'selection-screen' && AppState.fortuneTypes && AppState.fortuneTypes.length > 0) {
                setTimeout(() => this.renderCircleOrbit(AppState.fortuneTypes), 30);
            }
        },

        // ⭕ 核心需求彻底根治：八方灵签围绕成正八边形完美圆周，绝对像素坐标定位，零CSS解析兼容隐患，每次随机打乱
        renderCircleOrbit(types) {
            const orbitRing = document.getElementById('orbit-ring');
            if (!orbitRing) return;
            orbitRing.innerHTML = '';

            // 每次进入或刷新时顺序随机打乱
            const shuffledTypes = [...types].sort(() => Math.random() - 0.5);
            AppState.cachedShuffledTypes = shuffledTypes;
            const total = shuffledTypes.length;

            const stage = document.getElementById('circle-orbit-stage');
            const clientW = stage ? stage.clientWidth : 0;
            const stageW = clientW > 0 ? clientW : Math.min(window.innerWidth > 0 ? (window.innerWidth - 28) : 390, 420);
            const clientH = stage ? stage.clientHeight : 0;
            const stageH = clientH > 0 ? clientH : stageW;

            // 根据容器尺寸精准自适应半径与卡片尺寸
            let radius = 152;
            let nodeW = 76;
            let nodeH = 82;

            if (stageW <= 360) {
                radius = 118;
                nodeW = 64;
                nodeH = 70;
            } else if (stageW <= 420) {
                radius = 132;
                nodeW = 68;
                nodeH = 76;
            } else if (stageW <= 480) {
                radius = 146;
                nodeW = 72;
                nodeH = 80;
            }

            const cx = stageW / 2;
            const cy = stageH / 2;

            const hoverName = document.getElementById('center-hover-name');
            const hoverDesc = document.getElementById('center-hover-desc');

            shuffledTypes.forEach((type, index) => {
                // 360 度圆周等分正八边形分布，正上方为 -90deg，等角间隔 45deg
                const angleDeg = (index / total) * 360 - 90;
                const angleRad = (angleDeg * Math.PI) / 180;

                // 核心突破：直接计算绝对left/top像素坐标，彻底杜绝calc()与CSS变量在移动端的解析bug！
                const left = Math.round(cx + radius * Math.cos(angleRad) - nodeW / 2);
                const top = Math.round(cy + radius * Math.sin(angleRad) - nodeH / 2);

                const node = document.createElement('div');
                node.className = `orbit-node${type.isPro ? ' pro-node' : ''}`;
                node.dataset.type = type.id;
                node.dataset.index = index;
                node.dataset.total = total;

                node.style.position = 'absolute';
                node.style.left = `${left}px`;
                node.style.top = `${top}px`;
                node.style.width = `${nodeW}px`;
                node.style.height = `${nodeH}px`;
                node.style.transform = 'none';

                node.innerHTML = `
                    <div class="node-icon">${type.icon}</div>
                    <div class="node-name">${type.name}</div>
                    ${type.isPro ? '<span class="node-pro-badge">PRO</span>' : ''}
                `;

                // 悬停动效
                node.addEventListener('mouseenter', (e) => {
                    if (hoverName) hoverName.textContent = type.name;
                    if (hoverDesc) hoverDesc.textContent = type.description;
                    if (window.Sound) window.Sound.playHover();
                    if (window.FX) {
                        const rect = node.getBoundingClientRect();
                        window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 8);
                    }
                    if (tg?.HapticFeedback) tg.HapticFeedback.selectionChanged();
                });

                node.addEventListener('mouseleave', () => {
                    if (hoverName) hoverName.textContent = '旋转星盘';
                    if (hoverDesc) hoverDesc.textContent = '悬停或点击八方灵签';
                });

                node.addEventListener('click', (e) => {
                    if (window.Sound) window.Sound.playClick();
                    if (window.FX) {
                        window.FX.createRipple(e);
                        window.FX.burstGold(e.clientX, e.clientY, 20);
                    }
                    this.handleTypeClick(type);
                });

                orbitRing.appendChild(node);
            });
        },

        // 动态适配屏幕尺寸改变，仅调整位置不打乱已有顺序
        updateOrbitPositions() {
            const orbitRing = document.getElementById('orbit-ring');
            const stage = document.getElementById('circle-orbit-stage');
            if (!orbitRing || !stage) return;

            const nodes = orbitRing.querySelectorAll('.orbit-node');
            if (!nodes.length) return;

            const stageW = stage.clientWidth || 390;
            const stageH = stage.clientHeight || stageW;

            let radius = 152;
            let nodeW = 76;
            let nodeH = 82;

            if (stageW <= 360) {
                radius = 118;
                nodeW = 64;
                nodeH = 70;
            } else if (stageW <= 420) {
                radius = 132;
                nodeW = 68;
                nodeH = 76;
            } else if (stageW <= 480) {
                radius = 146;
                nodeW = 72;
                nodeH = 80;
            }

            const cx = stageW / 2;
            const cy = stageH / 2;

            nodes.forEach(node => {
                const index = parseInt(node.dataset.index, 10);
                const total = parseInt(node.dataset.total, 10) || 8;
                const angleDeg = (index / total) * 360 - 90;
                const angleRad = (angleDeg * Math.PI) / 180;

                const left = Math.round(cx + radius * Math.cos(angleRad) - nodeW / 2);
                const top = Math.round(cy + radius * Math.sin(angleRad) - nodeH / 2);

                node.style.left = `${left}px`;
                node.style.top = `${top}px`;
                node.style.width = `${nodeW}px`;
                node.style.height = `${nodeH}px`;
            });
        },

        renderGrid(types) {
            const grid = document.getElementById('fortune-grid');
            if (!grid) return;
            grid.innerHTML = '';

            types.forEach(type => {
                const card = document.createElement('div');
                card.className = `fortune-card-item${type.isPro ? ' pro-card' : ''}`;
                card.dataset.type = type.id;
                card.innerHTML = `
                    <div class="item-icon">${type.icon}</div>
                    <div class="item-name">${type.name}</div>
                    <div class="item-desc">${type.description}</div>
                    ${type.isPro ? '<span class="item-pro-badge">PRO</span>' : ''}
                `;

                card.addEventListener('mouseenter', () => {
                    if (window.Sound) window.Sound.playHover();
                    if (window.FX) {
                        const rect = card.getBoundingClientRect();
                        window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 6);
                    }
                    if (tg?.HapticFeedback) tg.HapticFeedback.selectionChanged();
                });

                card.addEventListener('click', (e) => {
                    if (window.Sound) window.Sound.playClick();
                    if (window.FX) {
                        window.FX.createRipple(e);
                        window.FX.burstGold(e.clientX, e.clientY, 20);
                    }
                    this.handleTypeClick(type);
                });

                grid.appendChild(card);
            });
        },

        switchView(mode) {
            AppState.currentView = mode;
            try {
                localStorage.setItem('ai_chouqian_view_pref', mode);
            } catch (e) {}

            const ringBtn = document.getElementById('view-ring-btn');
            const gridBtn = document.getElementById('view-grid-btn');
            const circleStage = document.getElementById('circle-orbit-stage');
            const gridStage = document.getElementById('fortune-grid');

            if (mode === 'ring') {
                if (ringBtn) ringBtn.classList.add('active');
                if (gridBtn) gridBtn.classList.remove('active');
                if (circleStage) circleStage.classList.remove('hidden');
                if (gridStage) gridStage.classList.add('hidden');
            } else {
                if (gridBtn) gridBtn.classList.add('active');
                if (ringBtn) ringBtn.classList.remove('active');
                if (gridStage) gridStage.classList.remove('hidden');
                if (circleStage) circleStage.classList.add('hidden');
            }
        },

        handleTypeClick(type) {
            if (type.isPro && !AppState.isPro && AppState.userRole !== 'admin') {
                AppState.pendingProType = type;
                this.showProInterceptModal(type);
                return;
            }
            this.selectFortuneType(type.id, type.name, false);
        },

        showProInterceptModal(type) {
            const modal = document.getElementById('pro-intercept-modal');
            const titleEl = document.getElementById('pro-modal-title');
            const msgEl = document.getElementById('pro-modal-msg');
            const pointsBtn = document.getElementById('use-points-draw-btn');
            const starsBtn = document.getElementById('open-stars-from-pro-btn');

            const pointsCost = (AppState.config?.siteConfig?.pointsPerDraw) || 10;
            if (titleEl) titleEl.textContent = `🔒【${type.name}】PRO 专属灵签`;
            if (msgEl) {
                msgEl.textContent = `【${type.name}】为专属进阶法门。您可以消耗 ${pointsCost} 功德积分请示，或升级为 PRO 尊享会员每日畅解！当前积分：${AppState.userPoints}`;
            }

            if (pointsBtn) {
                if (AppState.userPoints < pointsCost) {
                    pointsBtn.textContent = `功德积分不足 (${AppState.userPoints}/${pointsCost})`;
                    pointsBtn.disabled = true;
                    pointsBtn.style.opacity = '0.5';
                } else {
                    pointsBtn.textContent = `消耗 ${pointsCost} 功德积分请示`;
                    pointsBtn.disabled = false;
                    pointsBtn.style.opacity = '1';
                }
            }

            if (starsBtn) {
                const proPkg = (AppState.config?.starsPackages || []).find(p => p.type === 'pro') || { stars: 50, durationDays: 30 };
                starsBtn.textContent = `⭐ 升级 PRO 尊享 (${proPkg.stars} Stars / ${proPkg.durationDays || 30}天)`;
            }

            if (modal) modal.classList.remove('hidden');
        },

        hideProInterceptModal() {
            const modal = document.getElementById('pro-intercept-modal');
            if (modal) modal.classList.add('hidden');
        },

        selectFortuneType(typeId, typeName, usePoints = false) {
            AppState.currentFortuneType = typeId;
            AppState.currentFortuneTypeName = typeName;
            AppState.usePointsForCurrentDraw = usePoints;
            this.showScreen('drawing-screen');
            
            const badge = document.getElementById('current-deity-badge');
            if (badge) badge.textContent = `叩拜求向：${typeName}${usePoints ? ' (功德请示)' : ''}`;

            const questionInput = document.getElementById('user-question');
            if (questionInput) questionInput.value = '';
        },

        // 需求2修复：抽签流程（全流程积分二次确认闭环）
        async performDraw() {
            if (AppState.isDrawing) return;

            const drawBtn = document.getElementById('draw-btn');
            const questionInput = document.getElementById('user-question');
            AppState.userQuestion = questionInput ? questionInput.value.trim() : '';

            // 额度与积分判断
            const willDeductPoints = (AppState.userTimes <= 0 || AppState.usePointsForCurrentDraw) && AppState.userRole !== 'admin';
            const pointsCost = AppState.config?.siteConfig?.pointsPerDraw || 10;

            if (willDeductPoints) {
                if (AppState.userPoints < pointsCost) {
                    if (window.Sound) window.Sound.playClick();
                    this.showToast('今日求签次数已满且积分不足，请使用 Stars 充值');
                    this.showStarsModal();
                    return;
                }

                if (!AppState.pointsDeductionPreConfirmed) {
                    const confirmed = await this.confirmPointsDeduction({
                        title: '消耗功德积分确认',
                        actionName: `${AppState.currentFortuneTypeName || '灵签'} 起签求问`,
                        cost: pointsCost,
                        currentPoints: AppState.userPoints,
                        desc: '今日免费起签次数已用完，确认使用功德积分进行本次诚心起签推演？'
                    });
                    if (!confirmed) {
                        return;
                    }
                }
            }
            AppState.pointsDeductionPreConfirmed = false;

            AppState.isDrawing = true;
            if (drawBtn) drawBtn.disabled = true;

            if (window.Sound) window.Sound.playClick();
            if (window.FX && drawBtn) {
                const rect = drawBtn.getBoundingClientRect();
                window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 25);
            }

            const wrapperEl = document.getElementById('sacred-cylinder-wrapper');
            const tubeEl = document.getElementById('fortune-tube');
            const destinyStick = document.getElementById('destiny-stick');
            const destinyTitle = document.getElementById('destiny-stick-title');
            const destinyNum = document.getElementById('destiny-stick-num');

            if (destinyStick) {
                destinyStick.classList.add('hidden');
                destinyStick.classList.remove('emerging');
            }

            // 启动拟真签筒摇晃与竹签高频撞击震颤动画
            if (wrapperEl) wrapperEl.classList.add('shaking');
            if (tubeEl) tubeEl.classList.add('shaking');

            // 播放逼真竹签连环碰撞摩擦音效
            if (window.Sound) window.Sound.playRattleSequence(2200);

            if (tg?.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');

            // 1. 发起后端扣费与鉴权
            const drawPromise = API.drawFortune(AppState.currentFortuneType, AppState.usePointsForCurrentDraw);
            // 2. 发起获取签文
            const stickPromise = API.fetchFortuneStick(AppState.currentFortuneType);

            await new Promise(resolve => setTimeout(resolve, 2200));
            if (wrapperEl) wrapperEl.classList.remove('shaking');
            if (tubeEl) tubeEl.classList.remove('shaking');

            const [drawRes, stickRes] = await Promise.all([drawPromise, stickPromise]);

            if (drawRes && drawRes.success && stickRes && stickRes.success && stickRes.fortune) {
                AppState.userTimes = drawRes.times !== undefined ? drawRes.times : AppState.userTimes;
                AppState.userPoints = drawRes.points !== undefined ? drawRes.points : AppState.userPoints;
                updateQuotaDisplay();

                AppState.currentFortune = stickRes.fortune;

                // 🌟 神签破空跃升出筒动效（展示通用神圣道家灵符法签，绝不剧透具体签诗签号）
                if (destinyStick) {
                    destinyStick.classList.remove('hidden');
                    destinyStick.classList.add('emerging');
                }

                if (window.Sound) window.Sound.playStickEmerge();
                if (window.FX) {
                    window.FX.flashHolyLight();
                    const rect = destinyStick?.getBoundingClientRect();
                    if (rect) window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 35);
                }

                // 需求：出签后展示时间延长2秒（总共展示约 2.5 秒，配以动态倒计时横幅与即刻进入按钮）
                const countdownBanner = document.getElementById('stick-countdown-banner');
                const countdownSec = document.getElementById('countdown-sec');
                const skipCountdownBtn = document.getElementById('btn-skip-countdown');
                if (countdownBanner) countdownBanner.classList.remove('hidden');

                let remainingSec = 2;
                if (countdownSec) countdownSec.textContent = remainingSec;

                let countdownDone = false;
                const finishDrawingAndGoBwei = () => {
                    if (countdownDone) return;
                    countdownDone = true;
                    if (countdownBanner) countdownBanner.classList.add('hidden');
                    this.prepareBweiScreen();
                };

                if (skipCountdownBtn) {
                    skipCountdownBtn.onclick = (e) => {
                        if (window.Sound) window.Sound.playClick();
                        finishDrawingAndGoBwei();
                    };
                }

                const countdownInterval = setInterval(() => {
                    remainingSec--;
                    if (countdownSec) countdownSec.textContent = remainingSec;
                    if (remainingSec <= 0) {
                        clearInterval(countdownInterval);
                        finishDrawingAndGoBwei();
                    }
                }, 1000);
            } else {
                const errMsg = drawRes?.msg || stickRes?.error || '神意未明，请重整心念后重试';
                this.showToast(errMsg);
                if (drawBtn) drawBtn.disabled = false;
                AppState.isDrawing = false;
            }
        },

        prepareBweiScreen() {
            const verdictEl = document.getElementById('bwei-verdict');
            const descEl = document.getElementById('bwei-desc');
            const block1 = document.getElementById('bwei-1');
            const block2 = document.getElementById('bwei-2');
            const label1 = document.getElementById('bwei-label-1');
            const label2 = document.getElementById('bwei-label-2');

            if (verdictEl) verdictEl.textContent = '请诚心掷筊以定灵验';
            if (descEl) descEl.textContent = '周易古法：抽签后需掷筊请示神明是否赐允此签。';
            if (block1) block1.className = 'bwei-block bwei-left state-yang';
            if (block2) block2.className = 'bwei-block bwei-right state-yang';
            if (label1) label1.textContent = '左筊（待掷）';
            if (label2) label2.textContent = '右筊（待掷）';

            this.showScreen('bwei-screen');
            AppState.isDrawing = false;
            const drawBtn = document.getElementById('draw-btn');
            if (drawBtn) drawBtn.disabled = false;
        },

        // 需求2核心：掷筊事件与动效
        async performBwei() {
            const btn = document.getElementById('throw-bwei-btn');
            if (btn) btn.disabled = true;

            if (window.Sound) window.Sound.playClick();
            if (window.FX && btn) {
                const rect = btn.getBoundingClientRect();
                window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 20);
            }

            const blocks = document.getElementById('bwei-blocks');
            if (blocks) blocks.classList.add('flipping');

            if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('heavy');

            await new Promise(r => setTimeout(r, 750));
            if (blocks) blocks.classList.remove('flipping');

            const rawRes = await API.bwaBwei() || {};
            const isGranted = Boolean(rawRes.isGranted ?? rawRes.isHoly ?? (rawRes.result === '圣筊'));
            const result = rawRes.result || (isGranted ? '圣筊' : '笑筊');
            const description = rawRes.description || rawRes.desc || (isGranted ? '一阴一阳，神灵感应，允纳所求。此签真确！' : '双阳朝天，神明笑而不答，请诚心再掷。');
            const details = Array.isArray(rawRes.details) ? rawRes.details : (isGranted ? ['yang', 'yin'] : ['yang', 'yang']);

            const res = {
                ...rawRes,
                result,
                description,
                desc: description,
                isGranted,
                isHoly: isGranted,
                details
            };
            AppState.bweiResult = res;

            if (window.Sound) window.Sound.playBweiDrop(isGranted);

            const verdictEl = document.getElementById('bwei-verdict');
            const descEl = document.getElementById('bwei-desc');
            const b1 = document.getElementById('bwei-1');
            const b2 = document.getElementById('bwei-2');
            const l1 = document.getElementById('bwei-label-1');
            const l2 = document.getElementById('bwei-label-2');

            if (details && details.length >= 2) {
                if (b1) b1.className = `bwei-block bwei-left state-${details[0]}`;
                if (b2) b2.className = `bwei-block bwei-right state-${details[1]}`;
                if (l1) l1.textContent = details[0] === 'yang' ? '阳面（凸）' : '阴面（平）';
                if (l2) l2.textContent = details[1] === 'yang' ? '阳面（凸）' : '阴面（平）';
            }

            if (verdictEl) verdictEl.textContent = `【${result}】`;
            if (descEl) descEl.textContent = description;

            if (btn) btn.disabled = false;

            if (isGranted) {
                if (window.FX && verdictEl) {
                    window.FX.flashHolyLight();
                    const rect = verdictEl.getBoundingClientRect();
                    window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 35);
                }
                this.showToast('圣筊！神明允准赐签！', 2000);
                setTimeout(() => {
                    this.showFortuneResult(AppState.currentFortune, true);
                }, 1300);
            } else {
                this.showToast(`${result}：${description}`, 2800);
            }
        },

        showFortuneResult(fortune, bweiConfirmed) {
            const levelEl = document.getElementById('fortune-level');
            const titleEl = document.getElementById('fortune-title');
            const poemEl = document.getElementById('fortune-poem');
            const statusTag = document.getElementById('bwei-status-tag');

            if (levelEl) levelEl.textContent = fortune.level || '吉';
            if (titleEl) titleEl.textContent = fortune.title || '灵签';
            if (poemEl) poemEl.textContent = fortune.poem || '';

            if (statusTag) {
                statusTag.textContent = bweiConfirmed ? '✦ 圣筊印证 · 天机感应' : '✦ 诚心直视 · 意笃心明';
            }

            this.showScreen('result-screen');
        },

        async showInterpretation() {
            const fortune = AppState.currentFortune;
            if (!fortune) {
                this.showToast('请先抽取灵签');
                return;
            }

            if (window.Sound) {
                window.Sound.playClick();
                // 需求：解签过程和音效延长5秒（启动五音和鸣与太极钟磬深度推演音效）
                if (typeof window.Sound.playInterpretationSequence === 'function') {
                    window.Sound.playInterpretationSequence(5200);
                } else {
                    window.Sound.playCosmicSweep();
                }
            }
            if (window.FX) {
                window.FX.flashHolyLight();
                if (typeof window.FX.startCosmicNebula === 'function') {
                    window.FX.startCosmicNebula();
                }
            }

            const overlay = document.getElementById('loading-overlay');
            if (overlay) overlay.classList.add('cosmic-mode');

            // 5秒浩瀚宇宙银河天机推演动态文案
            const loadingSteps = [
                '✦ 叩问浩瀚星河，引动周天二十八宿星盘...',
                '✦ 银河回转，易道六十四卦玄机演化天命...',
                '✦ 诸神感应，大千星斗批解仙机神谕现世...'
            ];
            this.showLoading(loadingSteps[0]);
            let stepIdx = 0;
            const stepTimer = setInterval(() => {
                stepIdx = (stepIdx + 1) % loadingSteps.length;
                this.showLoading(loadingSteps[stepIdx]);
            }, 1700);

            try {
                // 并行发起API请求并保证至少5.2秒的深度解签仪式时长
                const [result] = await Promise.all([
                    API.interpretFortune(fortune, AppState.userQuestion),
                    new Promise(resolve => setTimeout(resolve, 5200))
                ]);
                clearInterval(stepTimer);
                if (overlay) overlay.classList.remove('cosmic-mode');
                if (window.FX && typeof window.FX.stopCosmicNebula === 'function') {
                    window.FX.stopCosmicNebula();
                    window.FX.flashHolyLight();
                }
                this.hideLoading();

                if (result && result.success) {
                    const data = result.interpretation;

                    document.getElementById('inter-level').textContent = fortune.level;
                    document.getElementById('inter-title').textContent = fortune.title;
                    document.getElementById('inter-poem').textContent = fortune.poem;
                    document.getElementById('inter-shi-yue').textContent = data.shiYue || '签诗流转，天机自现。';
                    document.getElementById('inter-xian-ji').textContent = data.xianJi || '守正行仁，待时而发。';
                    document.getElementById('inter-dian-gu').textContent = data.dianGu || '自古积善之家必有余庆。';

                    let interHtml = data.interpretation || fortune.interpretation || '';
                    if (result.useAI) {
                        interHtml += '\n\n✦ 东方易道大模型AI智能解析 · 仅供修德参鉴';
                    }
                    document.getElementById('inter-interpretation').textContent = interHtml;

                    this.showScreen('interpretation-screen');
                } else {
                    this.showToast('解签暂歇，请重试');
                }
            } catch (error) {
                clearInterval(stepTimer);
                if (overlay) overlay.classList.remove('cosmic-mode');
                if (window.FX && typeof window.FX.stopCosmicNebula === 'function') {
                    window.FX.stopCosmicNebula();
                }
                this.hideLoading();
                this.showToast('解签网络微澜，请稍后重试');
            }
        },

        reshuffle() {
            this.showScreen('drawing-screen');
        },

        goHome() {
            AppState.currentFortune = null;
            AppState.currentFortuneType = null;
            AppState.isDrawing = false;
            document.getElementById('tab-btn-sbti')?.classList.remove('active');
            document.getElementById('tab-btn-fortune')?.classList.add('active');
            this.showScreen('selection-screen');
            if (AppState.fortuneTypes && AppState.fortuneTypes.length > 0) {
                setTimeout(() => this.renderCircleOrbit(AppState.fortuneTypes), 30);
            }
        },

        // 📜 需求1&2重构：生成中国古代书法宣纸画卷 DOM (黄金律诗排版与防折行加固)
        buildAncientScrollDOM(fortune) {
            // 智能对诗文进行严格断句，支持换行、中文逗号句号分行，杜绝单句被掐断掉行
            const rawPoem = (fortune.poem || '').trim();
            let poemLines = [];
            const rawSegments = rawPoem.split('\n').map(s => s.trim()).filter(Boolean);
            rawSegments.forEach(seg => {
                // 如果段落中包含标点，且长度超过7个字，则按逗号、句号、分号等断句成七言/五言独立行
                if ((seg.includes('，') || seg.includes('。') || seg.includes('；') || seg.includes('！')) && seg.length > 7) {
                    const parts = seg.split(/([，。；！？])/);
                    let current = '';
                    for (let i = 0; i < parts.length; i++) {
                        current += parts[i];
                        if (i % 2 === 1) { // 遇到标点结束一句
                            if (current.trim()) poemLines.push(current.trim());
                            current = '';
                        }
                    }
                    if (current.trim()) poemLines.push(current.trim());
                } else {
                    poemLines.push(seg);
                }
            });
            if (poemLines.length === 0 && rawPoem) {
                poemLines = [rawPoem];
            }

            const poemHtml = poemLines.map(line => {
                let fSize = '15.5px';
                if (line.length >= 14) fSize = '12.5px';
                else if (line.length >= 11) fSize = '13.5px';
                else if (line.length >= 9) fSize = '14.5px';
                return `<div class="scroll-poem-line" style="font-size: ${fSize};">${line}</div>`;
            }).join('');
            const deityName = AppState.currentFortuneTypeName || AppState.currentFortuneType?.name || (typeof AppState.currentFortuneType === 'string' ? AppState.currentFortuneType : null) || fortune.type || '神明指引';
            const yearStr = '岁次丙午 · 天赐吉兆';

            const rawTitle = (fortune.title || '灵签').trim();
            // 自适应标题字号计算，确保与【中吉】徽章并列单行展示，坚决不折行
            let titleFontSize = '17px';
            if (rawTitle.length >= 11) {
                titleFontSize = '14px';
            } else if (rawTitle.length >= 9) {
                titleFontSize = '15px';
            } else if (rawTitle.length >= 7) {
                titleFontSize = '16px';
            }

            const scrollEl = document.createElement('div');
            scrollEl.className = 'ancient-scroll-container';
            scrollEl.id = 'offscreen-ancient-scroll';
            scrollEl.style.position = 'fixed';
            scrollEl.style.left = '-9999px';
            scrollEl.style.top = '0';
            scrollEl.style.zIndex = '-9999';

            scrollEl.innerHTML = `
                <!-- 顶部紫檀木卷轴装裱与青玉轴头 -->
                <div class="scroll-rod top-rod">
                    <div class="scroll-rod-knob"></div>
                    <div class="scroll-rod-knob"></div>
                </div>

                <!-- 宣纸底芯与水墨宋锦绫绢回纹边框 -->
                <div class="scroll-inner-paper">
                    <div class="scroll-brocade-border">
                        <!-- 朱砂法印引首与题额 -->
                        <div class="scroll-seal-header">
                            <div class="vermilion-seal">福緣寶鑒</div>
                            <div class="scroll-header-title">福 緣 靈 簽</div>
                            <div class="vermilion-seal">道法自然</div>
                        </div>

                        <!-- 灵签殿堂与签号签级（牌匾横额防折行一体化对齐，纯墨深黑不发灰） -->
                        <div class="scroll-fortune-heading" style="text-align: center; margin-bottom: 12px;">
                            <div class="scroll-fortune-deity" style="font-size: 13.5px; font-weight: 800; color: #854D0E !important; letter-spacing: 1.5px; margin-bottom: 6px;">✦ ${deityName} ✦</div>
                            <div class="scroll-fortune-plaque-row" style="display: inline-block; text-align: center; white-space: nowrap; background: #FFFDF9 !important; border: 2px solid #854D0E !important; padding: 6px 14px; border-radius: 8px; box-shadow: 0 3px 8px rgba(133, 77, 14, 0.2); max-width: 96%; vertical-align: middle;">
                                <span class="scroll-fortune-title-large" style="font-size: ${titleFontSize}; font-weight: 900 !important; color: #0A0502 !important; -webkit-text-fill-color: #0A0502 !important; letter-spacing: 1.2px; white-space: nowrap; word-break: keep-all; line-height: 1.2; text-shadow: none !important; opacity: 1 !important; display: inline-block; vertical-align: middle;">【${rawTitle}】</span>
                                <span class="scroll-fortune-badge-red" style="background-color: #B91C1C !important; background: #B91C1C !important; color: #FFFFFF !important; -webkit-text-fill-color: #FFFFFF !important; font-size: 12px !important; font-weight: 900 !important; padding: 3px 9px !important; border-radius: 4px !important; letter-spacing: 1px; box-shadow: 0 2px 5px rgba(185, 28, 28, 0.5) !important; border: 1.5px solid #7F1D1D !important; white-space: nowrap; word-break: keep-all; opacity: 1 !important; display: inline-block; vertical-align: middle; margin-left: 8px;">${fortune.level || '吉'}</span>
                            </div>
                        </div>

                        <!-- 核心诗文古法排版：朱丝栏古典信笺对仗规范 -->
                        <div class="scroll-poem-card">
                            <div class="scroll-poem-grid-inner">
                                ${poemHtml}
                            </div>
                        </div>

                        <!-- 诗曰与仙机（并列典雅小品） -->
                        ${(fortune.shiYue || fortune.xianJi) ? `
                        <div class="scroll-dual-section-grid">
                            ${fortune.shiYue ? `
                            <div class="scroll-compact-box">
                                <div class="scroll-section-label"><span class="vermilion-bullet">📜</span> 诗曰</div>
                                <div class="scroll-section-content">${fortune.shiYue}</div>
                            </div>` : ''}
                            ${fortune.xianJi ? `
                            <div class="scroll-compact-box">
                                <div class="scroll-section-label"><span class="vermilion-bullet">✨</span> 仙机</div>
                                <div class="scroll-section-content">${fortune.xianJi}</div>
                            </div>` : ''}
                        </div>` : ''}

                        <!-- 古典典故 -->
                        ${fortune.dianGu ? `
                        <div class="scroll-section-box">
                            <div class="scroll-section-label"><span class="vermilion-bullet">📖</span> 典故</div>
                            <div class="scroll-section-content">${fortune.dianGu}</div>
                        </div>` : ''}

                        <!-- 大师批注与解签 -->
                        ${fortune.interpretation ? `
                        <div class="scroll-section-box highlight-box">
                            <div class="scroll-section-label"><span class="vermilion-bullet">✦</span> 圣意批解</div>
                            <div class="scroll-section-content interpretation-text">${fortune.interpretation.replace(/\n/g, '<br/>')} ✦</div>
                        </div>` : ''}

                        <!-- 底部落款题跋与私印 -->
                        <div class="scroll-footer-colophon">
                            <div class="colophon-meta">
                                <div>${yearStr}</div>
                                <div style="font-size: 10.5px; color: #78350F; margin-top: 3px; letter-spacing: 1px;">心存至诚 · 万事吉昌</div>
                            </div>
                            <div class="colophon-seals">
                                <div class="square-seal-red">
                                    <span>大吉</span>
                                    <span>大利</span>
                                </div>
                                <div class="square-seal-red">
                                    <span>有求</span>
                                    <span>必应</span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 底部紫檀木卷轴装裱与青玉轴头 -->
                <div class="scroll-rod bottom-rod">
                    <div class="scroll-rod-knob"></div>
                    <div class="scroll-rod-knob"></div>
                </div>
            `;
            return scrollEl;
        },

        // 需求2核心：生成古代书法画卷截图并呼起全途径分享
        async shareResult() {
            const fortune = AppState.currentFortune;
            if (!fortune) return;

            const tg = window.Telegram?.WebApp;
            if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('medium');

            this.showLoading('正在绘制中国古代书法福缘画卷...');

            try {
                if (typeof html2canvas === 'undefined') {
                    throw new Error('截屏组件未加载，使用文字分享');
                }

                // 挂载离屏古代书法宣纸卷轴 DOM
                const scrollDOM = this.buildAncientScrollDOM(fortune);
                document.body.appendChild(scrollDOM);

                // 2倍超清抗锯齿宣纸渲染
                const canvas = await html2canvas(scrollDOM, {
                    backgroundColor: null,
                    scale: 2.5,
                    useCORS: true,
                    logging: false,
                    allowTaint: true
                });

                // 渲染后移除离屏节点
                document.body.removeChild(scrollDOM);
                this.hideLoading();

                const dataUrl = canvas.toDataURL('image/png');
                const titleStr = fortune.title || '灵签';
                const shareDeity = AppState.currentFortuneTypeName || AppState.currentFortuneType?.name || fortune.type || '神明殿堂';
                const shareText = `🎋【东方灵签 2.0 · 古法灵签】\n我在【${shareDeity}】求得：【${titleStr}】(${fortune.level || '吉'})\n\n📜 签诗：\n${fortune.poem || ''}\n\n心怀善念，所愿皆安！✨`;

                this.showShareModal(dataUrl, shareText, titleStr);

            } catch (err) {
                console.error('一键生成书法画卷分享异常:', err);
                this.hideLoading();
                
                const text = `🎋【${fortune.title}】(${fortune.level})\n\n📜 签诗：\n${fortune.poem}\n\n心怀善念，所愿皆安！`;
                if (navigator.clipboard) {
                    await navigator.clipboard.writeText(text).catch(() => {});
                }
                this.showToast('签诗文字已复制，可直接发送好友');
            }
        },

        // 核心：全途径分享选择器，让用户自由选择把截图分享给好友的各种途径，绝不静默下载照片
        showShareChooser({ title = '东方灵签', text = '', imgDataUrl = '', fileName = '', onSaveAlbum = null }) {
            let chooser = document.getElementById('share-chooser-modal');
            if (!chooser) {
                chooser = document.createElement('div');
                chooser.id = 'share-chooser-modal';
                chooser.className = 'custom-modal-overlay';
                chooser.style.zIndex = '10050';
                document.body.appendChild(chooser);
            }

            chooser.innerHTML = `
                <div class="custom-modal-dialog" style="max-width: 380px; padding: 20px 18px; border-radius: 20px; background: linear-gradient(160deg, #181528, #0F0D1A); border: 1.5px solid rgba(245, 158, 11, 0.4); box-shadow: 0 20px 50px rgba(0, 0, 0, 0.85); animation: modalPop 0.25s cubic-bezier(0.16, 1, 0.3, 1);">
                    <div class="custom-modal-header" style="margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;">
                        <h3 style="font-size: 16px; font-weight: 800; color: #FDE68A; display: flex; align-items: center; gap: 8px; margin: 0;">
                            <span>📤</span> 分享给好友
                        </h3>
                        <button class="modal-close-btn" id="share-chooser-close-btn" style="background: none; border: none; font-size: 20px; color: #94A3B8; cursor: pointer; padding: 4px 6px; line-height: 1;">✕</button>
                    </div>
                    <p style="font-size: 12px; color: #CBD5E1; margin: 0 0 14px 0; line-height: 1.4; text-align: left;">
                        请选择您要把截图分享给好友的途径：
                    </p>
                    <div class="share-channels-list" style="display: flex; flex-direction: column; gap: 10px;">
                        <!-- 途径 1：Telegram 选人发送 -->
                        <button class="share-channel-btn" id="channel-tg-share-btn" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: rgba(37, 99, 235, 0.2); border: 1.5px solid #3B82F6; border-radius: 12px; color: #FFFFFF; cursor: pointer; text-align: left; transition: all 0.2s ease;">
                            <span style="font-size: 24px; flex-shrink: 0;">✈️</span>
                            <div style="flex: 1;">
                                <div style="font-size: 14px; font-weight: 700; color: #93C5FD;">Telegram 选人发送</div>
                                <div style="font-size: 11px; color: #BFDBFE; opacity: 0.85; margin-top: 2px;">调起好友与群聊列表，一键发送</div>
                            </div>
                            <span style="font-size: 14px; color: #93C5FD;">➔</span>
                        </button>

                        <!-- 途径 2：系统全途径分享 -->
                        <button class="share-channel-btn" id="channel-sys-share-btn" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: rgba(5, 150, 105, 0.2); border: 1.5px solid #10B981; border-radius: 12px; color: #FFFFFF; cursor: pointer; text-align: left; transition: all 0.2s ease;">
                            <span style="font-size: 24px; flex-shrink: 0;">🌐</span>
                            <div style="flex: 1;">
                                <div style="font-size: 14px; font-weight: 700; color: #6EE7B7;">系统全途径分享</div>
                                <div style="font-size: 11px; color: #A7F3D0; opacity: 0.85; margin-top: 2px;">支持隔空投送、微信及更多社交应用</div>
                            </div>
                            <span style="font-size: 14px; color: #6EE7B7;">➔</span>
                        </button>

                        <!-- 途径 3：复制海报与文案 -->
                        <button class="share-channel-btn" id="channel-copy-btn" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: rgba(147, 51, 234, 0.2); border: 1.5px solid #A855F7; border-radius: 12px; color: #FFFFFF; cursor: pointer; text-align: left; transition: all 0.2s ease;">
                            <span style="font-size: 24px; flex-shrink: 0;">📋</span>
                            <div style="flex: 1;">
                                <div style="font-size: 14px; font-weight: 700; color: #D8B4FE;">复制海报与文案</div>
                                <div style="font-size: 11px; color: #E9D5FF; opacity: 0.85; margin-top: 2px;">复制至系统剪贴板，在聊天框直接粘贴</div>
                            </div>
                            <span style="font-size: 14px; color: #D8B4FE;">➔</span>
                        </button>

                        ${onSaveAlbum ? `
                        <!-- 途径 4：保存海报到相册 (仅供需要时选用) -->
                        <button class="share-channel-btn" id="channel-save-album-btn" style="display: flex; align-items: center; gap: 12px; padding: 12px 14px; background: rgba(217, 119, 6, 0.2); border: 1.5px solid #F59E0B; border-radius: 12px; color: #FFFFFF; cursor: pointer; text-align: left; transition: all 0.2s ease;">
                            <span style="font-size: 24px; flex-shrink: 0;">💾</span>
                            <div style="flex: 1;">
                                <div style="font-size: 14px; font-weight: 700; color: #FCD34D;">保存海报至相册</div>
                                <div style="font-size: 11px; color: #FDE68A; opacity: 0.85; margin-top: 2px;">将高清图片保存到手机本地相册或下载目录</div>
                            </div>
                            <span style="font-size: 14px; color: #FCD34D;">➔</span>
                        </button>
                        ` : ''}
                    </div>

                    <div style="margin-top: 14px; text-align: center;">
                        <button id="share-chooser-cancel-btn" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); border-radius: 10px; color: #CBD5E1; padding: 8px 24px; font-size: 13px; cursor: pointer; font-weight: 600;">
                            取消
                        </button>
                    </div>
                </div>
            `;

            chooser.classList.remove('hidden');

            const closeChooser = () => chooser.classList.add('hidden');
            chooser.querySelector('#share-chooser-close-btn').onclick = closeChooser;
            chooser.querySelector('#share-chooser-cancel-btn').onclick = closeChooser;
            chooser.onclick = (e) => {
                if (e.target === chooser) closeChooser();
            };

            // 途径 1：Telegram 选人发送
            chooser.querySelector('#channel-tg-share-btn').onclick = async () => {
                const tg = window.Telegram?.WebApp;
                if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('medium');
                this.showToast('正在调起 Telegram 选人发送...', 2000);

                let uploadedUrl = '';
                if (imgDataUrl && imgDataUrl.startsWith('data:image/')) {
                    try {
                        const upRes = await fetch(API_BASE + "/api/share/upload-scroll", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ image: imgDataUrl, title: title || '东方灵签' })
                        });
                        const upData = await upRes.json();
                        if (upData && upData.success && upData.imageUrl) {
                            uploadedUrl = upData.imageUrl;
                        }
                    } catch (e) {
                        console.warn('上传分享图片临时链失败，使用默认链接兜底:', e);
                    }
                }

                const shareUrl = uploadedUrl || window.location.href;
                const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(text || '')}`;

                if (tg && typeof tg.openTelegramLink === 'function') {
                    tg.openTelegramLink(tgUrl);
                } else {
                    window.open(tgUrl, '_blank');
                }
                closeChooser();
            };

            // 途径 2：系统全途径分享
            chooser.querySelector('#channel-sys-share-btn').onclick = async () => {
                const tg = window.Telegram?.WebApp;
                if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('medium');

                try {
                    let blob = null;
                    try {
                        const parts = imgDataUrl.split(',');
                        const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
                        const bstr = atob(parts[1]);
                        let n = bstr.length;
                        const u8arr = new Uint8Array(n);
                        while (n--) u8arr[n] = bstr.charCodeAt(n);
                        blob = new Blob([u8arr], { type: mime });
                    } catch (e) {
                        const res = await fetch(imgDataUrl);
                        blob = await res.blob();
                    }

                    const shareFileName = fileName || `东方灵签_${Date.now()}.png`;
                    const file = new File([blob], shareFileName, { type: 'image/png' });

                    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
                        closeChooser();
                        await navigator.share({
                            title: title || '东方灵签',
                            text: text || '',
                            files: [file]
                        });
                        this.showToast('✅ 系统分享已调起！');
                        return;
                    } else if (navigator.share) {
                        closeChooser();
                        await navigator.share({
                            title: title || '东方灵签',
                            text: text || '',
                            url: window.location.href
                        });
                        this.showToast('✅ 系统分享已调起！');
                        return;
                    }
                } catch (err) {
                    if (err.name === 'AbortError') return;
                    console.warn('系统原生分享唤起失败，尝试剪贴板降级:', err);
                }

                // 降级：写入剪贴板
                if (navigator.clipboard) {
                    await navigator.clipboard.writeText(text || '').catch(() => {});
                    this.showToast('✅ 分享文案已复制到剪贴板，可前往微信/好友聊天粘贴发送！', 3000);
                    closeChooser();
                }
            };

            // 途径 3：复制海报与文案
            chooser.querySelector('#channel-copy-btn').onclick = async () => {
                const tg = window.Telegram?.WebApp;
                if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('medium');

                let copiedImage = false;
                try {
                    let blob = null;
                    try {
                        const parts = imgDataUrl.split(',');
                        const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
                        const bstr = atob(parts[1]);
                        let n = bstr.length;
                        const u8arr = new Uint8Array(n);
                        while (n--) u8arr[n] = bstr.charCodeAt(n);
                        blob = new Blob([u8arr], { type: mime });
                    } catch (e) {
                        const res = await fetch(imgDataUrl);
                        blob = await res.blob();
                    }

                    if (blob && navigator.clipboard && window.ClipboardItem) {
                        await navigator.clipboard.write([
                            new ClipboardItem({ 'image/png': blob })
                        ]);
                        copiedImage = true;
                    }
                } catch (e) {
                    console.warn('复制图片至剪贴板降级:', e);
                }

                if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(text || '').catch(() => {});
                }

                if (copiedImage) {
                    this.showToast('✅ 海报与文案已复制到剪贴板！可在聊天框直接 ⌘+V 粘贴发送给好友');
                } else {
                    this.showToast('✅ 分享文案已复制到剪贴板！可在任意聊天输入框粘贴');
                }
                closeChooser();
            };

            // 途径 4：保存海报到相册
            if (onSaveAlbum) {
                const saveBtn = chooser.querySelector('#channel-save-album-btn');
                if (saveBtn) {
                    saveBtn.onclick = () => {
                        closeChooser();
                        onSaveAlbum();
                    };
                }
            }
        },

        // 需求3核心：真机长按手势识别、多途径分享矩阵与真实保存相册
        showShareModal(imgDataUrl, shareText, titleStr) {
            let modal = document.getElementById('share-preview-modal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'share-preview-modal';
                modal.className = 'custom-modal-overlay';
                document.body.appendChild(modal);
            }

            modal.innerHTML = `
                <div class="custom-modal-dialog" style="max-width: 440px; padding: 18px 16px;">
                    <div class="custom-modal-header" style="margin-bottom: 12px;">
                        <h3 style="font-size: 16px; color: #FDE68A; display: flex; align-items: center; gap: 6px;">
                            <span>📜</span> 福缘画卷已成 · 古法墨宝
                        </h3>
                        <button class="modal-close-btn" id="share-modal-close-btn">✕</button>
                    </div>
                    <div class="custom-modal-body" style="text-align: center;">
                        <p class="modal-desc" style="margin-bottom: 10px; font-size: 12px; color: #CBD5E1;">
                            💡 <strong>长按图片</strong> 可直接保存到相册或发送给好友
                        </p>
                        
                        <!-- 画卷预览与长按识别外壳 -->
                        <div class="scroll-preview-wrapper" id="scroll-img-wrapper" title="长按画卷可快速保存或分享">
                            <img src="${imgDataUrl}" alt="${titleStr}" class="scroll-preview-img" id="scroll-preview-img" />
                            <div class="long-press-indicator" id="long-press-indicator"></div>
                        </div>

                        <!-- 长按触发或快捷唤出的操作菜单 -->
                        <div id="long-press-action-sheet" class="long-press-action-sheet hidden">
                            <div class="action-sheet-title">✦ 快捷福缘操作 ✦</div>
                            <div class="action-sheet-grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                                <button class="action-sheet-btn" id="sheet-sys-share-btn">
                                    <span style="font-size: 20px;">📤</span>
                                    <span>分享给好友</span>
                                </button>
                                <button class="action-sheet-btn" id="sheet-save-album-btn">
                                    <span style="font-size: 20px;">💾</span>
                                    <span>保存画卷到相册</span>
                                </button>
                            </div>
                        </div>

                        <!-- 核心分享与相册保存按钮组（双列对称高清布局） -->
                        <div class="share-modal-btn-grid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 14px;">
                            <button class="action-btn modal-share-action-btn" id="modal-sys-share-btn" style="font-size: 14px; font-weight: 800; padding: 13px 8px; background: #059669; color: #FFFFFF; border: 2px solid #34D399; box-shadow: 0 4px 14px rgba(5, 150, 105, 0.45); border-radius: 12px; display: flex; align-items: center; justify-content: center; gap: 6px;">
                                <span>📤</span> 分享给好友
                            </button>
                            <button class="action-btn modal-share-action-btn" id="modal-download-btn" style="font-size: 14px; font-weight: 800; padding: 13px 8px; background: #D97706; color: #FFFFFF; border: 2px solid #FCD34D; box-shadow: 0 4px 14px rgba(217, 119, 6, 0.45); border-radius: 12px; display: flex; align-items: center; justify-content: center; gap: 6px;">
                                <span>💾</span> 保存画卷原图
                            </button>
                        </div>
                    </div>
                </div>
            `;

            modal.classList.remove('hidden');

            const closeModal = () => modal.classList.add('hidden');
            modal.querySelector('#share-modal-close-btn').onclick = closeModal;
            modal.onclick = (e) => {
                if (e.target === modal) closeModal();
            };

            // 1. 分享给好友（调起全途径分享选择器，让用户自由选择途径，绝不静默下载照片）
            const handleSysShare = () => {
                const tg = window.Telegram?.WebApp;
                if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred("medium");

                this.showShareChooser({
                    title: "福缘画卷 · " + titleStr,
                    text: shareText,
                    imgDataUrl: imgDataUrl,
                    fileName: "福缘画卷_" + titleStr + ".png"
                });
            };

            // 2. 保存画卷原图至手机相册 / 系统相册
            const handleSaveImg = async () => {
                const tg = window.Telegram?.WebApp;
                if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred('medium');

                this.showLoading('正在为您保存画卷至相册...');

                const fileName = `福缘画卷_${titleStr}_${Date.now()}.png`;

                // 辅助函数：同步将 Base64 DataURL 转换为 Blob
                const convertDataUrlToBlob = (dataUrl) => {
                    try {
                        const parts = dataUrl.split(',');
                        const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
                        const bstr = atob(parts[1]);
                        let n = bstr.length;
                        const u8arr = new Uint8Array(n);
                        while (n--) {
                            u8arr[n] = bstr.charCodeAt(n);
                        }
                        return new Blob([u8arr], { type: mime });
                    } catch (e) {
                        return null;
                    }
                };

                let blob = convertDataUrlToBlob(imgDataUrl);
                if (!blob) {
                    try {
                        const res = await fetch(imgDataUrl);
                        blob = await res.blob();
                    } catch (e) {
                        console.warn('获取图片Blob失败:', e);
                    }
                }

                let savedViaTg = false;

                // 途径 1：Telegram WebApp 8.0+ 官方原生文件下载并保存相册接口 (downloadFile)
                if (tg && typeof tg.downloadFile === 'function') {
                    try {
                        const upRes = await fetch(API_BASE + "/api/share/upload-scroll", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ image: imgDataUrl, title: titleStr })
                        });
                        const upData = await upRes.json();
                        if (upData && upData.success && upData.imageUrl) {
                            tg.downloadFile({
                                url: upData.imageUrl,
                                file_name: fileName
                            }, (accepted) => {
                                console.log('Telegram downloadFile 响应状态:', accepted);
                            });
                            savedViaTg = true;
                        }
                    } catch (tgErr) {
                        console.warn('Telegram downloadFile 接口调用失败，继续备用方案:', tgErr);
                    }
                }

                // 途径 2：移动端 (尤其是 iOS Safari / Webview) 的原生存储图像桥梁：Web Share API
                // 在 iOS 沙盒中普通 a.download 默认进入“文件 App/下载项”，通过 Web Share 的“存储图像”是直接入册的最有效官方途径
                const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
                if (blob && isIOS && !savedViaTg && navigator.share && navigator.canShare) {
                    try {
                        const file = new File([blob], fileName, { type: 'image/png' });
                        if (navigator.canShare({ files: [file] })) {
                            this.hideLoading();
                            await navigator.share({
                                title: '福缘画卷 · ' + titleStr,
                                files: [file]
                            });
                            this.showToast('💾 已唤起保存！点击【存储图像】即可直接存入手机相册');
                            return;
                        }
                    } catch (shareErr) {
                        if (shareErr.name === 'AbortError') {
                            this.hideLoading();
                            return;
                        }
                        console.warn('Web Share 存图失败，使用锚点下载兜底:', shareErr);
                    }
                }

                // 途径 3：Blob URL 锚点下载（Android 系统及 PC 浏览器：直接存入相册/下载目录）
                let anchorSuccess = false;
                if (blob) {
                    try {
                        const blobUrl = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.download = fileName;
                        a.href = blobUrl;
                        document.body.appendChild(a);
                        a.click();
                        setTimeout(() => {
                            document.body.removeChild(a);
                            URL.revokeObjectURL(blobUrl);
                        }, 2500);
                        anchorSuccess = true;
                    } catch (blobErr) {
                        console.warn('Blob URL 下载失败:', blobErr);
                    }
                }

                // 途径 4：基础直链降级兜底
                if (!anchorSuccess && !savedViaTg) {
                    const a = document.createElement('a');
                    a.download = fileName;
                    a.href = imgDataUrl;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                }

                this.hideLoading();
                if (savedViaTg) {
                    this.showToast('💾 已触发画卷保存！请在 Telegram 提示中确认保存到相册，亦可长按画卷存储');
                } else if (isIOS) {
                    this.showToast('💾 画卷已触发保存！若相册未显示，可长按上方画卷选择【存储图像】直接入册');
                } else {
                    this.showToast('💾 画卷已成功保存至手机相册 / 下载目录！');
                }
            };

            // 绑定主按钮点击事件
            modal.querySelector('#modal-sys-share-btn').onclick = handleSysShare;
            modal.querySelector('#modal-download-btn').onclick = handleSaveImg;

            // 绑定快捷菜单点击事件
            const sheet = modal.querySelector('#long-press-action-sheet');
            modal.querySelector('#sheet-sys-share-btn').onclick = () => { sheet.classList.add('hidden'); handleSysShare(); };
            modal.querySelector('#sheet-save-album-btn').onclick = () => { sheet.classList.add('hidden'); handleSaveImg(); };

            // 5. 真正的长按手势识别（触摸 & 鼠标统一，计时 500ms 判定长按）
            const imgWrapper = modal.querySelector('#scroll-img-wrapper');
            let pressTimer = null;
            let startX = 0;
            let startY = 0;
            let isLongPressed = false;

            const onTouchStart = (e) => {
                isLongPressed = false;
                imgWrapper.classList.add('pressing');
                const touch = e.touches ? e.touches[0] : e;
                startX = touch.clientX;
                startY = touch.clientY;

                pressTimer = setTimeout(() => {
                    isLongPressed = true;
                    imgWrapper.classList.remove('pressing');
                    
                    const tg = window.Telegram?.WebApp;
                    if (tg?.HapticFeedback) {
                        tg.HapticFeedback.impactOccurred('heavy');
                        tg.HapticFeedback.notificationOccurred('success');
                    }
                    if (window.Sound) window.Sound.playBell();
                    if (window.FX) {
                        const rect = imgWrapper.getBoundingClientRect();
                        window.FX.burstGold(rect.left + rect.width / 2, rect.top + rect.height / 2, 30);
                    }

                    // 弹出长按快捷操作面板
                    sheet.classList.remove('hidden');
                    this.showToast('✨ 已触发长按！可在此快捷保存或全途径分享');
                }, 520);
            };

            const onTouchMove = (e) => {
                const touch = e.touches ? e.touches[0] : e;
                if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 12) {
                    clearTimeout(pressTimer);
                    imgWrapper.classList.remove('pressing');
                }
            };

            const onTouchEnd = () => {
                clearTimeout(pressTimer);
                imgWrapper.classList.remove('pressing');
            };

            imgWrapper.addEventListener('touchstart', onTouchStart, { passive: true });
            imgWrapper.addEventListener('touchmove', onTouchMove, { passive: true });
            imgWrapper.addEventListener('touchend', onTouchEnd);
            imgWrapper.addEventListener('touchcancel', onTouchEnd);

            imgWrapper.addEventListener('mousedown', onTouchStart);
            window.addEventListener('mousemove', onTouchMove);
            window.addEventListener('mouseup', onTouchEnd);
        },

        // Telegram Stars 弹窗
        async showStarsModal() {
            const modal = document.getElementById('stars-modal');
            const listEl = document.getElementById('stars-packages-list');
            if (!modal || !listEl) return;

            // 实时确保拉取到管理员最新保存的数值与价格
            try {
                const freshCfg = await API.getConfig();
                if (freshCfg && freshCfg.starsPackages) {
                    AppState.config = freshCfg;
                }
            } catch (e) {}

            const packages = AppState.config?.starsPackages || [
                { id: "pkg_points_50", name: "功德仙丹包", stars: 10, type: "points", points: 50, desc: "充值 50 点功德积分，尊享 5 次深度解签推演", isPro: false },
                { id: "pkg_points_150", name: "功德无量包", stars: 25, type: "points", points: 150, desc: "超值充值 150 点功德积分，畅享命理因事深度推演", isPro: false },
                { id: "pkg_pro_lifetime", name: "终身尊享缘主", stars: 50, type: "pro", points: 500, desc: "永久解锁专属签种，每日 20 次求签与尊享特权", isPro: true }
            ];

            listEl.innerHTML = packages.map(pkg => {
                const isPro = pkg.type === 'pro' || pkg.isPro === true || (pkg.id && pkg.id.includes('pro'));
                const valueBadge = isPro 
                    ? `<span class="pkg-val-badge pro-badge">👑 ${pkg.durationDays ? `+${pkg.durationDays} 天 PRO 尊享` : '终身 PRO 尊享'}${pkg.points ? ` (+${pkg.points}积分)` : ''}</span>`
                    : `<span class="pkg-val-badge points-badge">🪙 +${pkg.points || 50} 功德积分</span>`;
                const descText = pkg.desc || pkg.description || (isPro ? '永久解锁专属签种，每日 20 次求签与尊享特权' : '用于多次请示进阶法门');
                return `
                    <div class="stars-package-card" data-id="${pkg.id}">
                        <div class="pkg-info-col">
                            <div class="pkg-name-row">
                                <span class="pkg-name">⭐ ${pkg.name}</span>
                            </div>
                            <div class="pkg-badge-row">
                                ${valueBadge}
                            </div>
                            <div class="pkg-desc">${descText}</div>
                        </div>
                        <div class="pkg-action-col">
                            <button class="pkg-buy-btn" data-id="${pkg.id}">
                                <span class="pkg-price-text">${pkg.stars} ⭐ Stars</span>
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.pkg-buy-btn').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const pkgId = btn.dataset.id;
                    if (window.Sound) window.Sound.playClick();
                    if (window.FX) window.FX.createRipple(e);
                    await UI.handleBuyStars(pkgId, btn);
                });
            });

            modal.classList.remove('hidden');
        },

        hideStarsModal() {
            const modal = document.getElementById('stars-modal');
            if (modal) modal.classList.add('hidden');
        },

        async handleBuyStars(packageId, btnEl = null) {
            const origHtml = btnEl ? btnEl.innerHTML : '';
            if (btnEl) {
                btnEl.classList.add('loading');
                btnEl.innerHTML = '<span class="btn-spinner"></span> 唤起支付...';
            }

            const invRes = await API.createStarsInvoice(packageId);

            if (btnEl) {
                btnEl.classList.remove('loading');
                btnEl.innerHTML = origHtml;
            }

            if (!invRes.success) {
                UI.showToast(invRes.error || '创建 Stars 支付发票失败');
                return;
            }

            // 1. Telegram WebApp 内原生收银台 (openInvoice)
            if (invRes.invoiceLink && window.Telegram?.WebApp?.openInvoice) {
                try {
                    window.Telegram.WebApp.openInvoice(invRes.invoiceLink, async (status) => {
                        if (status === 'paid') {
                            UI.showLoading('正在核验 Stars 交易履约...');
                            const conf = await API.confirmStarsPayment(packageId, invRes.orderId);
                            UI.hideLoading();

                            UI.showToast('🎉 Telegram Stars 扣除并支付成功！法缘已充盈！', 3500);
                            if (window.Sound) window.Sound.playBell();
                            if (window.FX) window.FX.flashHolyLight();

                            await API.getUserProfile();
                            UI.hideStarsModal();
                            UI.hideProInterceptModal();
                        } else if (status === 'cancelled') {
                            UI.showToast('Stars 支付已取消');
                        } else {
                            UI.showToast('支付状态：' + status);
                        }
                    });
                    return;
                } catch (openErr) {
                    console.warn('openInvoice 异常，尝试备用跳转:', openErr);
                }
            }

            // 2. 如果有真实发票链接但不在 TG 容器内或 openInvoice 不可用，跳转 Telegram 原生协议链接
            if (invRes.invoiceLink) {
                if (window.Telegram?.WebApp?.openTelegramLink) {
                    window.Telegram.WebApp.openTelegramLink(invRes.invoiceLink);
                } else if (window.Telegram?.WebApp?.openLink) {
                    window.Telegram.WebApp.openLink(invRes.invoiceLink);
                } else {
                    window.location.href = invRes.invoiceLink;
                }
                UI.showToast('已唤起官方 Stars 收银台');
                return;
            }

            // 3. 沙盒/网页测试环境无缝一键确认体验
            const pkgName = invRes.pkg?.name || '功德套餐';
            const pkgStars = invRes.pkg?.stars || 0;
            const confirmed = confirm("【Telegram Stars 功德充值】\n\n确认花费 " + pkgStars + " Stars 立即开通「" + pkgName + "」吗？\n\n（当前为网页端或沙盒环境，点击确定将即时完成核销入库，赋予对应权限与积分）");
            if (confirmed) {
                UI.showLoading('正在生效 Stars 权益...');
                const conf = await API.confirmStarsPayment(packageId, invRes.orderId);
                UI.hideLoading();

                if (conf && conf.success) {
                    UI.showToast('🎉 充值成功！' + (conf.message || '权益已生效'), 3500);
                    if (window.Sound) window.Sound.playBell();
                    if (window.FX) window.FX.flashHolyLight();

                    await API.getUserProfile();
                    UI.hideStarsModal();
                    UI.hideProInterceptModal();
                } else {
                    UI.showToast('履约入库异常: ' + (conf?.error || '请联系道长'));
                }
            }
        },

        // 管理员控制台与事件
        showAdminModal() {
            // 严格安全控制：不在 TELEGRAM_ADMIN_IDS 管理员白名单中的用户禁止打开任何管理界面
            if (!AppState.isAdmin && AppState.userRole !== 'admin') {
                return;
            }
            const modal = document.getElementById('admin-modal');
            if (!modal) return;
            modal.classList.remove('hidden');

            const floatBtn = document.getElementById('admin-float-btn');
            if (floatBtn) floatBtn.style.display = 'none';

            // 优先恢复有效管理员凭证与状态
            const savedToken = localStorage.getItem('ai_chouqian_admin_token') || localStorage.getItem('agy_admin_token');
            const savedPwd = localStorage.getItem('ai_chouqian_admin_pwd') || localStorage.getItem('agy_admin_pwd');
            if (savedPwd && !AppState.adminPassword) {
                AppState.adminPassword = savedPwd;
            }
            if (savedToken && !AppState.adminToken) {
                AppState.adminToken = savedToken;
                AppState.isAdmin = true;
                AppState.userRole = 'admin';
                AppState.isPro = true;
            }

            if (AppState.adminToken || (AppState.isAdmin && AppState.userRole === 'admin')) {
                this.showAdminPanel();
            } else {
                this.showAdminAuth();
            }
        },

        hideAdminModal() {
            const modal = document.getElementById('admin-modal');
            if (modal) modal.classList.add('hidden');
            const floatBtn = document.getElementById('admin-float-btn');
            if (floatBtn && AppState.isAdmin) floatBtn.style.display = 'block';
        },

        showAdminAuth() {
            const loginView = document.getElementById('admin-login-view');
            const panelView = document.getElementById('admin-panel-view');
            if (loginView) loginView.classList.remove('hidden');
            if (panelView) panelView.classList.add('hidden');
        },

        async showAdminPanel() {
            const loginView = document.getElementById('admin-login-view');
            const panelView = document.getElementById('admin-panel-view');
            if (loginView) loginView.classList.add('hidden');
            if (panelView) panelView.classList.remove('hidden');
            await this.loadAdminDashboard();
        },

        async loadAdminDashboard() {
            UI.showLoading('正在加载管理员后台数据...');
            let data = await API.getAdminData();

            // 智能自愈机制：若凭证因服务端重启或轮转失效，优先使用当前有效 Telegram 身份或本地口令静默重新鉴权
            if (!data || !data.success) {
                const tgUser = getTelegramUser();
                if (tgUser && tgUser.id) {
                    try {
                        const relogin = await API.adminLogin('', String(tgUser.id).trim());
                        if (relogin && relogin.success && relogin.token) {
                            AppState.adminToken = relogin.token;
                            localStorage.setItem('ai_chouqian_admin_token', relogin.token);
                            localStorage.setItem('agy_admin_token', relogin.token);
                            data = await API.getAdminData();
                        }
                    } catch (tgErr) {
                        console.warn('[Admin Auto-Healing] Telegram 白名单自愈跳过:', tgErr);
                    }
                }
                if (!data || !data.success) {
                    const pwd = (AppState.adminPassword || localStorage.getItem('ai_chouqian_admin_pwd') || localStorage.getItem('agy_admin_pwd') || '').trim();
                    if (pwd) {
                        try {
                            const relogin = await API.adminLogin(pwd);
                            if (relogin && relogin.success && relogin.token) {
                                AppState.adminToken = relogin.token;
                                localStorage.setItem('ai_chouqian_admin_token', relogin.token);
                                localStorage.setItem('agy_admin_token', relogin.token);
                                data = await API.getAdminData();
                            }
                        } catch (reErr) {
                            console.warn('[Admin Auto-Healing] 静默重新鉴权跳过:', reErr);
                        }
                    }
                }
            }
            UI.hideLoading();

            if (!data || !data.success) {
                UI.showToast(data?.error || '管理口令失效，请重新登录');
                AppState.adminToken = '';
                localStorage.removeItem('ai_chouqian_admin_token');
                localStorage.removeItem('agy_admin_token');
                // 仅在明确非管理员时才降级权限
                if (!AppState.isAdmin) {
                    AppState.userRole = 'user';
                }
                updateQuotaDisplay();
                this.showAdminAuth();
                return;
            }

            AppState.isAdmin = true;
            AppState.userRole = 'admin';
            AppState.isPro = true;
            updateQuotaDisplay();

            // 统计栏
            const stats = data.stats || {};
            const statsBar = document.getElementById('admin-stats-bar');
            if (statsBar) {
                statsBar.innerHTML = `
                    <div class="stat-item"><span class="stat-num">${stats.totalUsers || 0}</span><span class="stat-label">总缘主</span></div>
                    <div class="stat-item"><span class="stat-num">${stats.proUsers || 0}</span><span class="stat-label">PRO会员</span></div>
                    <div class="stat-item"><span class="stat-num">${stats.totalPoints || 0}</span><span class="stat-label">总功德池</span></div>
                `;
            }

            this.renderAdminUserTable(data.users || {});
            this.populateAdminConfigForms(data.config);
            this.renderAdminOrders();
        },

        async renderAdminOrders() {
            const tbody = document.getElementById('admin-orders-tbody');
            const statsBar = document.getElementById('admin-orders-stats-bar');
            if (!tbody) return;

            const res = await API.fetchAdminOrders();
            if (!res || !res.success) return;

            const stats = res.stats || {};
            if (statsBar) {
                statsBar.innerHTML = `
                    <div class="stat-item"><span class="stat-num">${stats.totalStars || 0} ⭐</span><span class="stat-label">总流水 Stars</span></div>
                    <div class="stat-item"><span class="stat-num">${stats.paidCount || 0}</span><span class="stat-label">已履约订单</span></div>
                    <div class="stat-item"><span class="stat-num">${stats.todayStars || 0} ⭐</span><span class="stat-label">今日进账 Stars</span></div>
                    <div class="stat-item"><span class="stat-num">${stats.todayCount || 0}</span><span class="stat-label">今日成交笔数</span></div>
                `;
            }

            const orders = res.orders || [];
            if (orders.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#94A3B8;padding:20px;">暂无 Stars 充值订单流水</td></tr>';
                return;
            }

            tbody.innerHTML = orders.map(o => `
                <tr>
                    <td><code style="font-size:11px;color:#CBD5E1;">${o.orderId}</code></td>
                    <td><b>${o.userName || o.userId}</b><br><span style="font-size:10px;color:#94A3B8;">${o.userId}</span></td>
                    <td>${o.packageName || o.packageId}</td>
                    <td><span style="color:#F59E0B;font-weight:800;">${o.starsAmount} ⭐</span></td>
                    <td style="font-size:11.5px;color:#94A3B8;">${o.paidAt ? new Date(o.paidAt).toLocaleString() : (o.createdAt ? new Date(o.createdAt).toLocaleString() : '-')}</td>
                    <td>
                        <span class="order-status-badge ${o.status === 'PAID' ? 'paid' : 'pending'}">
                            ${o.status === 'PAID' ? '已支付履约' : '待付款'}
                        </span>
                    </td>
                </tr>
            `).join('');
        },

        renderAdminUserTable(users) {
            const tbody = document.getElementById("admin-users-tbody");
            if (!tbody) return;

            const rawUsers = (users && typeof users === 'object') ? users : (AppState.adminUsersMap || {});
            // 严格过滤异常键名并自动合并重复的 Telegram 账号
            const cleanMap = {};
            const seenTgIds = new Map();
            for (const [uid, u] of Object.entries(rawUsers)) {
                if (!uid || uid === 'undefined' || uid === 'null' || uid === 'None' || !u || typeof u !== 'object') continue;
                if (!u.id || u.id === 'undefined' || u.id === 'null') u.id = uid;

                const tgKey = u.tgId ? String(u.tgId).trim() : (uid.startsWith('tg_') ? uid.slice(3) : (/^\d+$/.test(uid) ? uid : null));
                if (tgKey) {
                    const canonicalId = `tg_${tgKey}`;
                    if (seenTgIds.has(tgKey)) {
                        const existingKey = seenTgIds.get(tgKey);
                        const prev = cleanMap[existingKey];
                        if (prev) {
                            if (u.role === 'admin' || prev.role === 'admin') {
                                prev.role = 'admin';
                                prev.isAdmin = true;
                                prev.isPro = true;
                            } else if (u.role === 'pro' || prev.role === 'pro') {
                                prev.role = 'pro';
                                prev.isPro = true;
                            }
                            prev.times = Math.max(Number(prev.times) || 0, Number(u.times) || 0);
                            prev.points = Math.max(Number(prev.points) || 0, Number(u.points) || 0);
                            prev.nickname = prev.nickname || u.nickname || '';
                            prev.username = prev.username || u.username || '';
                        }
                        continue;
                    }
                    seenTgIds.set(tgKey, canonicalId);
                    cleanMap[canonicalId] = { ...u, id: canonicalId, tgId: tgKey };
                } else {
                    cleanMap[uid] = u;
                }
            }
            AppState.adminUsersMap = cleanMap;

            if (!AppState.adminUserSelectedIds) AppState.adminUserSelectedIds = new Set();
            if (!AppState.adminUserPageSize) AppState.adminUserPageSize = 20;
            if (!AppState.adminUserCurrentPage) AppState.adminUserCurrentPage = 1;

            const searchInput = document.getElementById('user-search-input');
            const kw = (searchInput?.value || '').toLowerCase().trim();

            const allEntries = Object.entries(AppState.adminUsersMap);
            const filtered = !kw ? allEntries : allEntries.filter(([uid, u]) => {
                return (uid && uid.toLowerCase().includes(kw)) ||
                       (u.nickname && String(u.nickname).toLowerCase().includes(kw)) ||
                       (u.username && String(u.username).toLowerCase().includes(kw));
            });

            const totalCount = filtered.length;
            const pageSize = AppState.adminUserPageSize;
            const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
            if (AppState.adminUserCurrentPage > totalPages) AppState.adminUserCurrentPage = totalPages;
            if (AppState.adminUserCurrentPage < 1) AppState.adminUserCurrentPage = 1;

            // 更新分页信息
            const pageInfo = document.getElementById('app-user-page-info');
            if (pageInfo) {
                pageInfo.textContent = `第 ${AppState.adminUserCurrentPage}/${totalPages} 页 (共 ${totalCount} 人)`;
            }

            const prevBtn = document.getElementById('app-user-prev-page');
            const nextBtn = document.getElementById('app-user-next-page');
            if (prevBtn) prevBtn.disabled = (AppState.adminUserCurrentPage <= 1);
            if (nextBtn) nextBtn.disabled = (AppState.adminUserCurrentPage >= totalPages);

            tbody.innerHTML = "";
            if (totalCount === 0) {
                tbody.innerHTML = "<tr><td colspan=\"6\" style=\"text-align:center; color:#94a3b8; padding:18px;\">暂无匹配的缘主数据</td></tr>";
                this.updateAdminUserSelectionUI();
                return;
            }

            const start = (AppState.adminUserCurrentPage - 1) * pageSize;
            const pageItems = filtered.slice(start, start + pageSize);

            pageItems.forEach(([uid, u]) => {
                const tr = document.createElement("tr");
                const isPro = !!u.isPro;
                const timesVal = u.times !== undefined ? u.times : 3;
                const pointsVal = u.points !== undefined ? u.points : 0;
                const userRole = u.role || (isPro ? "pro" : "user");
                const isChecked = AppState.adminUserSelectedIds.has(uid);

                const displayName = u.username ? "@" + u.username : (u.nickname || uid);
                const roleBadgeText = userRole === "admin" ? "⚡ 管理员" : (isPro || userRole === "pro" ? "⭐ PRO 尊享" : "居士");
                const roleBadgeClass = userRole === "admin" ? "badge-admin" : ((isPro || userRole === "pro") ? "badge-pro" : "badge-user");

                tr.className = `admin-user-card-tr ${isChecked ? 'selected' : ''}`;
                tr.innerHTML = `
                    <div class="user-card-header">
                        <label class="user-card-select-label">
                            <input type="checkbox" class="app-user-row-chk" data-uid="${uid}" ${isChecked ? 'checked' : ''} />
                            <div class="user-card-meta">
                                <span class="user-card-name" title="${displayName}">${displayName}</span>
                                <span class="user-card-uid">${uid}</span>
                            </div>
                        </label>
                        <span class="user-role-badge ${roleBadgeClass}">${roleBadgeText}</span>
                    </div>

                    <div class="user-card-body">
                        <div class="user-card-field-row">
                            <label class="field-label">权限等级</label>
                            <select class="admin-input-control admin-user-role-select" data-uid="${uid}">
                                <option value="user" ${userRole === "user" && !isPro ? "selected" : ""}>普通居士 (Free)</option>
                                <option value="pro" ${isPro || userRole === "pro" ? "selected" : ""}>👑 PRO 尊享会员</option>
                                <option value="admin" ${userRole === "admin" ? "selected" : ""}>⚡ 系统管理员 (Admin)</option>
                            </select>
                        </div>
                        <div class="user-card-field-grid">
                            <div class="user-card-col">
                                <label class="field-label">求签次数</label>
                                <div class="admin-input-group">
                                    <input type="number" class="admin-input-control admin-user-times-input" data-uid="${uid}" value="${timesVal}" min="0" max="9999" />
                                    <span class="admin-input-unit">次</span>
                                </div>
                            </div>
                            <div class="user-card-col">
                                <label class="field-label">功德积分</label>
                                <div class="admin-input-group">
                                    <input type="number" class="admin-input-control admin-user-points-input" data-uid="${uid}" value="${pointsVal}" min="0" max="999999" />
                                    <span class="admin-input-unit">分</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="user-card-actions">
                        <button class="admin-save-user-btn" data-uid="${uid}">💾 保存</button>
                        <button class="admin-del-user-btn" data-uid="${uid}">🗑️ 删除</button>
                    </div>
                `;

                // 绑定单体保存
                const saveBtn = tr.querySelector(".admin-save-user-btn");
                saveBtn.onclick = async () => {
                    if (window.Sound) window.Sound.playClick();
                    if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred("medium");

                    const origText = saveBtn.innerHTML;
                    saveBtn.innerHTML = "⏳ 保存中...";
                    saveBtn.disabled = true;

                    const roleSelect = tr.querySelector(".admin-user-role-select");
                    const timesInput = tr.querySelector(".admin-user-times-input");
                    const pointsInput = tr.querySelector(".admin-user-points-input");

                    const role = roleSelect ? roleSelect.value : "user";
                    const isProVal = (role === "pro") || (role === "admin" ? isPro : false);
                    const times = parseInt(timesInput ? timesInput.value : timesVal, 10) || 0;
                    const points = parseInt(pointsInput ? pointsInput.value : pointsVal, 10) || 0;

                    const res = await API.updateAdminUser(uid, {
                        role,
                        isPro: isProVal,
                        times,
                        points
                    });

                    saveBtn.disabled = false;
                    saveBtn.innerHTML = origText;

                    if (res && res.success) {
                        UI.showToast(`✅ 缘主 [${u.nickname || uid}] 档案已保存！`, 2200);
                        if (window.Sound) window.Sound.playBell();
                        UI.loadAdminDashboard();
                    } else {
                        UI.showToast(res?.error || "保存失败，请检查网络或权限");
                    }
                };

                // 绑定单体删除
                const delBtn = tr.querySelector(".admin-del-user-btn");
                delBtn.onclick = async () => {
                    const isAdmin = u.role === 'admin' || u.isAdmin;
                    let force = false;
                    if (isAdmin) {
                        if (!confirm(`⚠️ 警告：缘主【${u.nickname || uid}】具有系统管理员权限！\n确定要强制删除该管理员账号吗？此操作不可逆！`)) return;
                        force = true;
                    } else {
                        if (!confirm(`⚠️ 确定要删除缘主【${u.nickname || uid}】吗？此操作不可逆！`)) return;
                    }
                    delBtn.disabled = true;
                    delBtn.innerHTML = "⏳...";
                    const res = await API.deleteAdminUser(uid, force);
                    if (res && res.success) {
                        delete AppState.adminUsersMap[uid];
                        if (uid === 'undefined') delete AppState.adminUsersMap['undefined'];
                        AppState.adminUserSelectedIds.delete(uid);
                        UI.showToast(`已删除缘主 [${u.nickname || uid}]`, 2200);
                        UI.renderAdminUserTable();
                    } else {
                        delBtn.disabled = false;
                        delBtn.innerHTML = "🗑️ 删除";
                        UI.showToast(res?.error || "删除失败");
                    }
                };

                // 绑定复选框勾选
                const chk = tr.querySelector(".app-user-row-chk");
                chk.onchange = (e) => {
                    if (e.target.checked) {
                        AppState.adminUserSelectedIds.add(uid);
                        tr.classList.add('selected');
                    } else {
                        AppState.adminUserSelectedIds.delete(uid);
                        tr.classList.remove('selected');
                    }
                    UI.updateAdminUserSelectionUI();
                };

                tbody.appendChild(tr);
            });

            this.updateAdminUserSelectionUI();
        },

        updateAdminUserSelectionUI() {
            const count = AppState.adminUserSelectedIds ? AppState.adminUserSelectedIds.size : 0;
            const countEl = document.getElementById('app-user-sel-count');
            if (countEl) countEl.textContent = count;

            const batchBtn = document.getElementById('app-user-batch-del-btn');
            if (batchBtn) {
                batchBtn.style.display = count > 0 ? 'inline-flex' : 'none';
            }

            const selectAllChk = document.getElementById('admin-users-select-all');
            if (selectAllChk) {
                const currentChks = document.querySelectorAll('.app-user-row-chk');
                if (currentChks.length > 0 && Array.from(currentChks).every(c => c.checked)) {
                    selectAllChk.checked = true;
                } else {
                    selectAllChk.checked = false;
                }
            }
        },

        populateAdminConfigForms(config) {
            if (!config) return;

            // CMS 文案
            const t = config.uiTexts || {};
            const s = config.siteConfig || {};

            const setVal = (id, val) => {
                const el = document.getElementById(id);
                if (el && val !== undefined) el.value = val;
            };

            setVal('cfg-brand-title', (s.brandTitle || '东方灵签').replace(/东方玄学|AI好签|AI灵签/g, '东方灵签'));
            setVal('cfg-subtitle', s.subtitle);
            setVal('cfg-btn-draw', t.drawBtn);
            setVal('cfg-btn-bwei', t.bweiBtn);
            setVal('cfg-btn-interpret', t.interpretBtn);
            setVal('cfg-footer-text', s.footerText);

            // 规则参数
            setVal('cfg-daily-free-times', s.dailyFreeTimes);
            setVal('cfg-pro-daily-times', s.proDailyTimes);
            setVal('cfg-points-per-draw', s.pointsPerDraw);
            setVal('cfg-initial-points', s.initialUserPoints);

            // 八字测算收费项目（流年大运、紫微斗数、取名能手）
            const ps = config.paidServices || {};
            setVal('inapp-paid-liunian-points', ps.liunian?.points ?? 20);
            setVal('inapp-paid-ziwei-points', ps.ziwei?.points ?? 20);
            setVal('inapp-paid-qiming-points', ps.qiming?.points ?? 30);

            // 指定管理员白名单 IDs
            const adminIds = config.adminConfig?.adminTelegramIds || [];
            const adminIdsInput = document.getElementById('cfg-admin-telegram-ids');
            if (adminIdsInput) {
                adminIdsInput.value = Array.isArray(adminIds) ? adminIds.join(', ') : '';
            }

            // 签种 PRO 开关（现代精致胶囊卡片设计，防挤压折行）
            const togglesWrap = document.getElementById('admin-fortune-types-toggles');
            if (togglesWrap) {
                const settings = config.fortuneTypeSettings || {};
                togglesWrap.innerHTML = CANONICAL_FORTUNE_TYPES.map(item => {
                    let raw = settings[item.id];
                    if (!raw) {
                        for (const alias of item.aliases) {
                            if (settings[alias]) {
                                raw = settings[alias];
                                break;
                            }
                        }
                    }
                    let isPro = item.defaultPro;
                    if (raw) {
                        if (typeof raw.isPro === 'boolean') isPro = raw.isPro;
                        else if (typeof raw.proOnly === 'boolean') isPro = raw.proOnly;
                    }
                    return `
                        <label class="fortune-toggle-tile ${isPro ? 'pro-active' : ''}" data-id="${item.id}">
                            <div class="toggle-tile-left">
                                <span class="toggle-icon">${item.icon}</span>
                                <span class="toggle-title">${item.name}</span>
                            </div>
                            <div class="toggle-tile-right">
                                <input type="checkbox" class="cfg-fortune-pro-chk" data-id="${item.id}" ${isPro ? 'checked' : ''} />
                                <span class="toggle-pro-status">${isPro ? '⭐ PRO' : '免费'}</span>
                            </div>
                        </label>
                    `;
                }).join('');

                // 绑定点击联动高亮
                togglesWrap.querySelectorAll('.fortune-toggle-tile').forEach(tile => {
                    const chk = tile.querySelector('.cfg-fortune-pro-chk');
                    const statusSpan = tile.querySelector('.toggle-pro-status');
                    if (chk) {
                        chk.addEventListener('change', () => {
                            if (chk.checked) {
                                tile.classList.add('pro-active');
                                if (statusSpan) statusSpan.textContent = '⭐ PRO';
                            } else {
                                tile.classList.remove('pro-active');
                                if (statusSpan) statusSpan.textContent = '免费';
                            }
                        });
                    }
                });
            }

            // Stars 套餐编辑器
            this.renderAdminStarsEditor(config.starsPackages);
        },

        renderAdminStarsEditor(packages) {
            const starsWrap = document.getElementById("admin-stars-packages-editor");
            const quickWrap = document.getElementById("admin-stars-quick-editor");
            const pkgs = packages || AppState.config?.starsPackages || [];

            // 1. 渲染快速置顶价格编辑器 (在 tab-params 顶部，最显眼直观)
            if (quickWrap) {
                quickWrap.innerHTML = pkgs.map((pkg) => {
                    const isPro = pkg.type === "pro";
                    const badgeText = isPro ? "👑 PRO会员" : "🪙 功德积分";
                    const badgeColor = isPro ? "#F59E0B" : "#10B981";
                    const valUnit = isPro ? "天数(天)" : "积分(点)";
                    const val = isPro ? (pkg.durationDays || 30) : (pkg.points || 100);

                    return `
                        <div class="admin-quick-pkg-row" data-id="${pkg.id}" style="display: flex; flex-direction: column; gap: 8px; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.1); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px;">
                            <div style="display: flex; justify-content: space-between; align-items: center;">
                                <div style="display: flex; align-items: center; gap: 8px;">
                                    <span style="font-size: 11px; padding: 2px 7px; border-radius: 6px; background: ${badgeColor}22; color: ${badgeColor}; border: 1px solid ${badgeColor}55; font-weight: 700;">${badgeText}</span>
                                    <span style="font-weight: 700; font-size: 13.5px; color: #F8FAFC;">${pkg.name || '套餐'}</span>
                                </div>
                                <code style="font-size: 10px; color: #64748B;">${pkg.id}</code>
                            </div>
                            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                                <div>
                                    <label style="font-size: 11.5px; color: #FBBF24; display: block; margin-bottom: 4px; font-weight: 600;">⭐ 价格 (Stars)：</label>
                                    <input type="number" class="admin-input-control quick-pkg-stars" data-id="${pkg.id}" value="${pkg.stars || 10}" min="1" max="99999" style="font-weight: 800; color: #FBBF24; background: rgba(245, 158, 11, 0.08); border-color: rgba(245, 158, 11, 0.35);" />
                                </div>
                                <div>
                                    <label style="font-size: 11.5px; color: #34D399; display: block; margin-bottom: 4px; font-weight: 600;">获得数值 (${valUnit})：</label>
                                    <input type="number" class="admin-input-control quick-pkg-val" data-id="${pkg.id}" value="${val}" min="1" max="999999" style="font-weight: 800; color: #34D399; background: rgba(16, 185, 129, 0.08); border-color: rgba(16, 185, 129, 0.35);" />
                                </div>
                            </div>
                        </div>
                    `;
                }).join("");
            }

            // 2. 渲染完整高级套餐管理卡片 (在 tab-stars 中)
            if (starsWrap) {
                starsWrap.innerHTML = pkgs.map((pkg) => {
                    const isPro = pkg.type === "pro";
                    return `
                        <div class="admin-pkg-card" data-id="${pkg.id}">
                            <div class="admin-pkg-header">
                                <div style="display: flex; align-items: center; gap: 8px;">
                                    <select class="admin-select-control cfg-pkg-type" data-id="${pkg.id}" style="background: #1E1B2E; border: 1.5px solid #F59E0B; color: #FEF08A; font-size: 12px; font-weight: 700; padding: 4px 8px; border-radius: 8px;">
                                        <option value="pro" ${isPro ? "selected" : ""}>👑 PRO 会员套餐</option>
                                        <option value="points" ${!isPro ? "selected" : ""}>🪙 功德积分包</option>
                                    </select>
                                    <code class="admin-pkg-id">${pkg.id}</code>
                                </div>
                                <button type="button" class="admin-pkg-delete-btn" data-id="${pkg.id}" title="删除此套餐">
                                    🗑️ 删除此套餐
                                </button>
                            </div>
                            <div class="admin-pkg-row">
                                <label>套餐名称（前台显眼标题）：</label>
                                <input type="text" class="admin-input-control cfg-pkg-name" data-id="${pkg.id}" value="${pkg.name || ''}" placeholder="例如：30天 PRO 尊享会员 / 100 功德积分" />
                            </div>
                            <div class="admin-pkg-grid-2">
                                <div class="admin-pkg-field">
                                    <label>所需 Telegram Stars (⭐ 价格)：</label>
                                    <input type="number" class="admin-input-control cfg-pkg-stars" data-id="${pkg.id}" value="${pkg.stars || 50}" min="1" max="99999" placeholder="如 50" />
                                </div>
                                <div class="admin-pkg-field cfg-pkg-dynamic-field">
                                    <label class="cfg-pkg-val-label">${isPro ? "获得数值：有效天数（天）" : "获得数值：到账功德积分（点）"}：</label>
                                    <input type="number" class="admin-input-control cfg-pkg-dynamic-val" data-id="${pkg.id}" value="${isPro ? (pkg.durationDays || 30) : (pkg.points || 100)}" min="1" max="999999" placeholder="${isPro ? '天数如 30' : '积分点数如 100'}" />
                                </div>
                            </div>
                            <div class="admin-pkg-row" style="margin-top: 8px;">
                                <label>套餐权益说明（副标题描述）：</label>
                                <input type="text" class="admin-input-control cfg-pkg-desc" data-id="${pkg.id}" value="${pkg.description || ''}" placeholder="如：全签种解锁 + 每日20次求签额度" />
                            </div>
                        </div>
                    `;
                }).join("");

                // 绑定类型切换监听（动态改变“有效天数” vs “到账功德积分”标签与placeholder）
                starsWrap.querySelectorAll(".cfg-pkg-type").forEach(select => {
                    select.addEventListener("change", (e) => {
                        const card = select.closest(".admin-pkg-card");
                        if (!card) return;
                        const isProNow = select.value === "pro";
                        const labelEl = card.querySelector(".cfg-pkg-val-label");
                        const inputEl = card.querySelector(".cfg-pkg-dynamic-val");
                        if (labelEl) {
                            labelEl.textContent = isProNow ? "获得数值：有效天数（天）：" : "获得数值：到账功德积分（点）：";
                        }
                        if (inputEl) {
                            inputEl.placeholder = isProNow ? "天数如 30" : "积分点数如 100";
                        }
                    });
                });

                // 绑定删除按钮
                starsWrap.querySelectorAll(".admin-pkg-delete-btn").forEach(delBtn => {
                    delBtn.addEventListener("click", () => {
                        const card = delBtn.closest(".admin-pkg-card");
                        const pkgName = card?.querySelector(".cfg-pkg-name")?.value || "此套餐";
                        if (confirm(`确定要移除套餐【${pkgName}】吗？点击“保存”后彻底生效。`)) {
                            card.remove();
                            UI.showToast(`已从列表移除【${pkgName}】，请记得点击保存生效`);
                        }
                    });
                });
            }
        },

        applyConfigToDOM(config) {
            if (!config) return;
            const s = config.siteConfig || {};
            const t = config.uiTexts || {};

            // 1. 品牌主副标题同步（保障 东方灵签 纯正品牌名）
            let brandTitle = (s.brandTitle || '东方灵签').replace(/东方玄学|AI好签|AI灵签/g, '东方灵签');
            if (brandTitle.includes('东方灵签')) {
                brandTitle = '东方灵签';
            }
            document.querySelectorAll('.brand-title').forEach(el => el.textContent = brandTitle);
            document.title = `${brandTitle} 2.0 · 易道乾坤`;
            if (s.brandCrystal) {
                const crystal = s.brandCrystal.replace(/🔮/g, '☯️');
                document.querySelectorAll('.brand-crystal').forEach(el => el.textContent = crystal);
            }
            if (s.brandBadge) {
                document.querySelectorAll('.brand-badge').forEach(el => el.textContent = s.brandBadge.replace(/东方玄学|AI好签|AI灵签/g, '东方灵签'));
            }
            if (s.subtitle) {
                document.querySelectorAll('.brand-subtitle').forEach(el => el.textContent = s.subtitle);
            }

            // 2. 交互按键文案同步
            if (t.drawBtn) {
                const btn = document.getElementById('draw-btn');
                if (btn) btn.textContent = t.drawBtn;
            }
            if (t.bweiBtn) {
                const btn = document.getElementById('throw-bwei-btn');
                if (btn) btn.textContent = t.bweiBtn;
            }
            if (t.interpretBtn) {
                const btn = document.getElementById('interpret-btn');
                if (btn) btn.textContent = t.interpretBtn;
            }
            if (t.reshuffleBtn) {
                const btn = document.getElementById('reshuffle-btn');
                if (btn) btn.textContent = t.reshuffleBtn;
            }
            if (t.shareBtn) {
                const btn = document.getElementById('share-btn');
                if (btn) btn.textContent = t.shareBtn;
            }

            // 3. 底部文案同步
            if (s.footerText) {
                const f = document.getElementById('app-footer-text');
                if (f) f.textContent = s.footerText;
            }

            // 4. PRO 专属弹窗求签积分消耗文案同步
            const pointsCost = s.pointsPerDraw !== undefined ? s.pointsPerDraw : 10;
            const usePointsBtn = document.getElementById('use-points-draw-btn');
            if (usePointsBtn) {
                usePointsBtn.textContent = `🪙 消耗 ${pointsCost} 积分请示`;
            }
        }
    };

    function bindEvents() {
        // 窗口尺寸自适应监听
        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                if (AppState.currentView === 'ring') {
                    UI.updateOrbitPositions();
                }
            }, 100);
        });

        // 视图切换
        const ringBtn = document.getElementById('view-ring-btn');
        const gridBtn = document.getElementById('view-grid-btn');
        if (ringBtn) ringBtn.addEventListener('click', () => UI.switchView('ring'));
        if (gridBtn) gridBtn.addEventListener('click', () => UI.switchView('grid'));

        // 抽签与掷筊
        const drawBtn = document.getElementById('draw-btn');
        if (drawBtn) drawBtn.addEventListener('click', () => UI.performDraw());

        const throwBweiBtn = document.getElementById('throw-bwei-btn');
        if (throwBweiBtn) {
            throwBweiBtn.addEventListener('click', () => UI.performBwei());
        }

        const skipBweiBtn = document.getElementById('skip-bwei-btn');
        if (skipBweiBtn) skipBweiBtn.addEventListener('click', (e) => {
            if (window.Sound) window.Sound.playClick();
            if (window.FX) window.FX.createRipple(e);
            UI.showFortuneResult(AppState.currentFortune, false);
        });

        // 解签
        const interpretBtn = document.getElementById('interpret-btn');
        if (interpretBtn) interpretBtn.addEventListener('click', (e) => {
            if (window.FX) window.FX.createRipple(e);
            UI.showInterpretation();
        });

        // 重新求签
        const reshuffleBtn = document.getElementById('reshuffle-btn');
        if (reshuffleBtn) reshuffleBtn.addEventListener('click', (e) => {
            if (window.Sound) window.Sound.playClick();
            if (window.FX) window.FX.createRipple(e);
            UI.reshuffle();
        });

        // 分享福缘
        const shareBtn = document.getElementById('share-btn');
        if (shareBtn) shareBtn.addEventListener('click', (e) => {
            if (window.Sound) window.Sound.playClick();
            if (window.FX) {
                window.FX.createRipple(e);
                window.FX.burstGold(e.clientX, e.clientY, 20);
            }
            UI.shareResult();
        });

        const homeBtn = document.getElementById('back-home-btn');
        if (homeBtn) homeBtn.addEventListener('click', (e) => {
            if (window.Sound) window.Sound.playClick();
            if (window.FX) window.FX.createRipple(e);
            UI.goHome();
        });

        const backTypesBtn = document.getElementById('back-types-btn');
        if (backTypesBtn) backTypesBtn.addEventListener('click', (e) => {
            if (window.Sound) window.Sound.playClick();
            if (window.FX) window.FX.createRipple(e);
            UI.goHome();
        });

        // 音效开关
        const soundToggleBtn = document.getElementById('sound-toggle-btn');
        if (soundToggleBtn) {
            soundToggleBtn.addEventListener('click', (e) => {
                if (window.Sound) {
                    const isMuted = window.Sound.toggleMute();
                    soundToggleBtn.textContent = isMuted ? '🔇 静音' : '🔊 灵音';
                    soundToggleBtn.classList.toggle('muted', isMuted);
                    if (!isMuted) window.Sound.playClick();
                }
                if (window.FX) window.FX.createRipple(e);
            });
        }

        // Stars 充值弹窗
        const rechargeBtn = document.getElementById('recharge-stars-btn');
        if (rechargeBtn) rechargeBtn.addEventListener('click', () => UI.showStarsModal());
        const closeStarsBtn = document.getElementById('stars-modal-close');
        if (closeStarsBtn) closeStarsBtn.addEventListener('click', () => UI.hideStarsModal());

        // PRO 拦截弹窗按钮
        const proCloseBtn = document.getElementById('pro-modal-close');
        if (proCloseBtn) proCloseBtn.addEventListener('click', () => UI.hideProInterceptModal());

        const usePointsDrawBtn = document.getElementById('use-points-draw-btn');
        if (usePointsDrawBtn) {
            usePointsDrawBtn.addEventListener('click', async () => {
                const targetType = AppState.pendingProType;
                if (!targetType) {
                    UI.hideProInterceptModal();
                    return;
                }
                const pointsCost = (AppState.config?.siteConfig?.pointsPerDraw) || 10;
                if (AppState.userPoints < pointsCost) {
                    UI.showToast('功德积分不足，请使用 Stars 充值');
                    UI.hideProInterceptModal();
                    UI.showStarsModal();
                    return;
                }
                const confirmed = await UI.confirmPointsDeduction({
                    title: '功德积分起签确认',
                    actionName: `专属【${targetType.name}】求签`,
                    cost: pointsCost,
                    currentPoints: AppState.userPoints,
                    desc: `确认消耗 ${pointsCost} 点功德积分，破例开启【${targetType.name}】法门起签？`
                });
                if (!confirmed) return;
                AppState.pointsDeductionPreConfirmed = true;
                UI.hideProInterceptModal();
                UI.selectFortuneType(targetType.id, targetType.name, true);
            });
        }

        const openStarsFromProBtn = document.getElementById('open-stars-from-pro-btn');
        if (openStarsFromProBtn) {
            openStarsFromProBtn.addEventListener('click', () => {
                UI.hideProInterceptModal();
                UI.showStarsModal();
            });
        }

        // 管理员悬浮球 & 底栏入口 & 顶部快捷管理入口
        const adminFloatBtn = document.getElementById('admin-float-btn');
        if (adminFloatBtn) adminFloatBtn.addEventListener('click', () => UI.showAdminModal());
        const adminLoginTrigger = document.getElementById('admin-login-trigger');
        if (adminLoginTrigger) adminLoginTrigger.addEventListener('click', () => UI.showAdminModal());
        const adminQuickBtn = document.getElementById('admin-quick-btn');
        if (adminQuickBtn) adminQuickBtn.addEventListener('click', () => UI.showAdminModal());
        const adminCloseBtn = document.getElementById('admin-modal-close');
        if (adminCloseBtn) adminCloseBtn.addEventListener('click', () => UI.hideAdminModal());

        // 安全确认弹窗 Promise 工具函数 (完美兼容 Telegram WebApp & 手机端，彻底替代失效的 window.prompt)
        function showSafeConfirmDialog({ title, desc, expected }) {
            return new Promise((resolve) => {
                const modal = document.getElementById('admin-safe-confirm-modal');
                const titleEl = document.getElementById('safe-confirm-title');
                const descEl = document.getElementById('safe-confirm-desc');
                const expectedEl = document.getElementById('safe-confirm-expected');
                const inputEl = document.getElementById('safe-confirm-input');
                const cancelBtn = document.getElementById('safe-confirm-cancel');
                const okBtn = document.getElementById('safe-confirm-ok');

                if (!modal || !inputEl || !cancelBtn || !okBtn) {
                    // 回退到普通 prompt
                    const res = window.prompt(`${title}\n${desc}\n请输入: ${expected}`);
                    return resolve(res === expected);
                }

                if (titleEl) titleEl.textContent = title || '高危操作确认';
                if (descEl) descEl.textContent = desc || '';
                if (expectedEl) expectedEl.textContent = expected;
                inputEl.value = '';

                modal.classList.remove('hidden');
                modal.style.display = 'flex';
                // 彻底隐藏主界面悬浮球，防止穿透
                const floatBtn = document.getElementById('admin-float-btn');
                if (floatBtn) floatBtn.style.setProperty('display', 'none', 'important');
                setTimeout(() => {
                    inputEl.focus();
                    inputEl.select();
                }, 150);

                const cleanup = () => {
                    modal.classList.add('hidden');
                    modal.style.display = 'none';
                    if (floatBtn && AppState.isAdmin && document.getElementById('admin-modal')?.classList.contains('hidden')) {
                        floatBtn.style.display = 'block';
                    }
                    cancelBtn.onclick = null;
                    okBtn.onclick = null;
                    inputEl.onkeydown = null;
                };

                cancelBtn.onclick = () => {
                    cleanup();
                    resolve(false);
                };

                const executeConfirm = () => {
                    const val = inputEl.value.trim().toUpperCase();
                    if (val !== expected) {
                        UI.showToast(`口令输入错误！请输入【${expected}】`, 2500);
                        inputEl.focus();
                        return;
                    }
                    cleanup();
                    resolve(true);
                };

                okBtn.onclick = executeConfirm;
                inputEl.onkeydown = (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        executeConfirm();
                    } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cleanup();
                        resolve(false);
                    }
                };
            });
        }

        const adminLoginSubmit = document.getElementById('admin-login-submit');
        if (adminLoginSubmit) {
            adminLoginSubmit.addEventListener('click', async () => {
                const pwdInput = document.getElementById('admin-pwd-input');
                const errText = document.getElementById('admin-login-err');
                const pwd = pwdInput ? pwdInput.value.trim() : '';
                if (!pwd) {
                    if (errText) errText.textContent = '请输入管理密码';
                    return;
                }
                if (errText) errText.textContent = '正在核对管理凭证...';
                const res = await API.adminLogin(pwd);
                if (res.success && res.token) {
                    AppState.adminToken = res.token;
                    AppState.adminPassword = pwd;
                    AppState.isAdmin = true;
                    AppState.userRole = 'admin';
                    AppState.isPro = true;
                    localStorage.setItem('ai_chouqian_admin_token', res.token);
                    localStorage.setItem('agy_admin_token', res.token);
                    localStorage.setItem('ai_chouqian_admin_pwd', pwd);
                    localStorage.setItem('agy_admin_pwd', pwd);
                    if (errText) errText.textContent = '';
                    if (pwdInput) pwdInput.value = '';
                    updateQuotaDisplay();
                    UI.showToast('管理员验证成功');
                    await UI.showAdminPanel();
                } else {
                    if (errText) errText.textContent = (res && res.error) ? res.error : '管理密码错误，请重试';
                }
            });
        }

        const pwdInput = document.getElementById('admin-pwd-input');
        if (pwdInput && adminLoginSubmit) {
            pwdInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    adminLoginSubmit.click();
                }
            });
        }

        // 后台 Tabs 切换
        document.querySelectorAll('.admin-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
                document.querySelectorAll('.admin-tab-content').forEach(c => c.classList.add('hidden'));
                tab.classList.add('active');
                const targetId = tab.dataset.tab;
                const content = document.getElementById(targetId);
                if (content) content.classList.remove('hidden');
                if (targetId === 'tab-orders') {
                    UI.renderAdminOrders();
                }
            });
        });

        // 🚨 高危重置操作：用户数据清0
        const appUserClearAllBtn = document.getElementById('app-user-clear-all-btn');
        if (appUserClearAllBtn) {
            appUserClearAllBtn.addEventListener('click', async () => {
                const total = Object.keys(AppState.adminUsersMap || {}).length;
                const confirmed = await showSafeConfirmDialog({
                    title: '⚠️ 用户数据清0确认',
                    desc: `您确定要清空全部缘主数据吗？当前系统共有 ${total} 位缘主。\n\n为防误操作，清空后将自动保护并保留管理员账号。此操作不可逆！`,
                    expected: 'CLEAR_USERS'
                });

                if (!confirmed) return;

                appUserClearAllBtn.disabled = true;
                const origText = appUserClearAllBtn.innerHTML;
                appUserClearAllBtn.innerHTML = '⏳ 清理中...';

                const res = await API.resetAdminUsers('CLEAR_USERS');
                appUserClearAllBtn.disabled = false;
                appUserClearAllBtn.innerHTML = origText;

                if (res && res.success) {
                    AppState.adminUsersMap = res.remainingUsers || {};
                    AppState.adminUserSelectedIds.clear();
                    AppState.adminUserCurrentPage = 1;
                    UI.showToast(res.message || '用户数据已成功清0！', 3000);
                    UI.renderAdminUserTable();
                    await UI.loadAdminDashboard();
                } else {
                    UI.showToast(res?.error || '用户数据清0失败');
                }
            });
        }

        // 🚨 高危重置操作：财务流水清0 (统一处理函数，同时绑定用户权限主界面与财务流水标签页)
        const triggerOrdersClearAction = async (btnEl) => {
            const confirmed = await showSafeConfirmDialog({
                title: '⚠️ 财务流水清0确认',
                desc: '您确定要清空全部 Stars 财务流水与充值记录吗？\n清空后财务统计数据、今日成交与总流水均将归零，此操作不可逆！',
                expected: 'CLEAR_ORDERS'
            });

            if (!confirmed) return;

            const origText = btnEl ? btnEl.innerHTML : '⚠️ 财务流水清0';
            if (btnEl) {
                btnEl.disabled = true;
                btnEl.innerHTML = '⏳ 清理中...';
            }

            const res = await API.resetAdminOrders('CLEAR_ORDERS');
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.innerHTML = origText;
            }

            if (res && res.success) {
                UI.showToast(res.message || '财务流水已成功清0！', 3000);
                await UI.renderAdminOrders();
                await UI.loadAdminDashboard();
            } else {
                UI.showToast(res?.error || '财务流水清0失败');
            }
        };

        const appOrdersClearBtnMain = document.getElementById('app-orders-clear-btn-main');
        if (appOrdersClearBtnMain) {
            appOrdersClearBtnMain.addEventListener('click', () => triggerOrdersClearAction(appOrdersClearBtnMain));
        }

        const appOrdersClearBtn = document.getElementById('app-orders-clear-btn');
        if (appOrdersClearBtn) {
            appOrdersClearBtn.addEventListener('click', () => triggerOrdersClearAction(appOrdersClearBtn));
        }
        const userSearchInput = document.getElementById('user-search-input');
        if (userSearchInput) {
            userSearchInput.addEventListener('input', () => {
                AppState.adminUserCurrentPage = 1;
                UI.renderAdminUserTable();
            });
        }

        // 全选当页
        const appUserSelectAllBtn = document.getElementById('app-user-select-all-btn');
        if (appUserSelectAllBtn) {
            appUserSelectAllBtn.addEventListener('click', () => {
                document.querySelectorAll('.app-user-row-chk').forEach(c => {
                    const uid = c.dataset.uid;
                    if (uid) AppState.adminUserSelectedIds.add(uid);
                });
                UI.renderAdminUserTable();
                UI.showToast(`已选中当页缘主`);
            });
        }

        // 取消全选
        const appUserDeselectBtn = document.getElementById('app-user-deselect-btn');
        if (appUserDeselectBtn) {
            appUserDeselectBtn.addEventListener('click', () => {
                AppState.adminUserSelectedIds.clear();
                UI.renderAdminUserTable();
                UI.showToast('已取消勾选');
            });
        }

        // 批量删除
        const appUserBatchDelBtn = document.getElementById('app-user-batch-del-btn');
        if (appUserBatchDelBtn) {
            appUserBatchDelBtn.addEventListener('click', async () => {
                const count = AppState.adminUserSelectedIds ? AppState.adminUserSelectedIds.size : 0;
                if (count === 0) return;
                if (!confirm(`⚠️ 确定要批量删除已勾选的 ${count} 位缘主吗？此操作不可逆！`)) return;

                appUserBatchDelBtn.disabled = true;
                appUserBatchDelBtn.innerHTML = '⏳ 正在删除...';

                const ids = Array.from(AppState.adminUserSelectedIds);
                const res = await API.batchDeleteAdminUsers(ids);

                appUserBatchDelBtn.disabled = false;
                appUserBatchDelBtn.innerHTML = `🗑️ 批量删除 (<span id="app-user-sel-count">0</span>)`;

                if (res && res.success) {
                    if (Array.isArray(res.deletedIds)) {
                        res.deletedIds.forEach(id => {
                            delete AppState.adminUsersMap[id];
                            AppState.adminUserSelectedIds.delete(id);
                        });
                    }
                    UI.showToast(res.message || `成功删除 ${res.deletedCount} 位缘主！`, 2500);
                    UI.renderAdminUserTable();
                } else {
                    UI.showToast(res?.error || '批量删除失败');
                }
            });
        }

        // 每页条数
        const appUserPageSizeSelect = document.getElementById('app-user-pagesize');
        if (appUserPageSizeSelect) {
            appUserPageSizeSelect.addEventListener('change', (e) => {
                AppState.adminUserPageSize = parseInt(e.target.value, 10) || 20;
                AppState.adminUserCurrentPage = 1;
                UI.renderAdminUserTable();
            });
        }

        // 上一页 / 下一页
        const appUserPrevPage = document.getElementById('app-user-prev-page');
        if (appUserPrevPage) {
            appUserPrevPage.addEventListener('click', () => {
                if (AppState.adminUserCurrentPage > 1) {
                    AppState.adminUserCurrentPage--;
                    UI.renderAdminUserTable();
                }
            });
        }
        const appUserNextPage = document.getElementById('app-user-next-page');
        if (appUserNextPage) {
            appUserNextPage.addEventListener('click', () => {
                AppState.adminUserCurrentPage++;
                UI.renderAdminUserTable();
            });
        }

        // 表头全选
        const adminUsersSelectAll = document.getElementById('admin-users-select-all');
        if (adminUsersSelectAll) {
            adminUsersSelectAll.addEventListener('change', (e) => {
                const checked = e.target.checked;
                document.querySelectorAll('.app-user-row-chk').forEach(c => {
                    const uid = c.dataset.uid;
                    if (!uid) return;
                    if (checked) AppState.adminUserSelectedIds.add(uid);
                    else AppState.adminUserSelectedIds.delete(uid);
                });
                UI.renderAdminUserTable();
            });
        }

        // 保存 CMS 文案
        const saveCmsBtn = document.getElementById('save-cms-btn');
        if (saveCmsBtn) {
            saveCmsBtn.addEventListener('click', async () => {
                const newTexts = {
                    drawBtn: document.getElementById('cfg-btn-draw')?.value || '',
                    bweiBtn: document.getElementById('cfg-btn-bwei')?.value || '',
                    interpretBtn: document.getElementById('cfg-btn-interpret')?.value || ''
                };
                const newSiteConfig = {
                    brandTitle: document.getElementById('cfg-brand-title')?.value || '',
                    subtitle: document.getElementById('cfg-subtitle')?.value || '',
                    footerText: document.getElementById('cfg-footer-text')?.value || ''
                };
                const res = await API.updateAdminConfig({ uiTexts: newTexts, siteConfig: newSiteConfig });
                if (res.success) {
                    UI.showToast('✅ CMS 文案已更新生效');
                    AppState.config = res.config;
                    UI.applyConfigToDOM(res.config);
                } else {
                    UI.showToast('保存失败: ' + res.error);
                }
            });
        }

        // 保存规则与价格定价（包含 PRO会员与功德充值价格自定义）
        const saveParamsBtn = document.getElementById('save-params-btn');
        if (saveParamsBtn) {
            saveParamsBtn.addEventListener('click', async () => {
                if (window.Sound) window.Sound.playClick();
                saveParamsBtn.disabled = true;
                const origText = saveParamsBtn.innerHTML;
                saveParamsBtn.innerHTML = '⏳ 正在保存全部设置...';

                const newSiteConfig = {
                    dailyFreeTimes: parseInt(document.getElementById('cfg-daily-free-times')?.value) || 3,
                    proDailyTimes: parseInt(document.getElementById('cfg-pro-daily-times')?.value) || 20,
                    pointsPerDraw: parseInt(document.getElementById('cfg-points-per-draw')?.value) || 10,
                    initialUserPoints: parseInt(document.getElementById('cfg-initial-points')?.value) || 50
                };
                const newSettings = {};
                const allFortuneChks = Array.from(document.querySelectorAll('.cfg-fortune-pro-chk'));
                CANONICAL_FORTUNE_TYPES.forEach(item => {
                    const chk = allFortuneChks.find(el => el.dataset.id === item.id);
                    const isChecked = chk ? chk.checked : item.defaultPro;
                    const entry = {
                        id: item.id,
                        name: item.name,
                        icon: item.icon,
                        isPro: isChecked,
                        proOnly: isChecked
                    };
                    newSettings[item.id] = entry;
                    for (const alias of item.aliases) {
                        newSettings[alias] = entry;
                    }
                });

                // 收集置顶快速价格编辑器的数值
                let updatedStarsPackages = [...(AppState.config?.starsPackages || [])];
                const quickRows = document.querySelectorAll('.admin-quick-pkg-row');
                if (quickRows.length > 0) {
                    quickRows.forEach(row => {
                        const id = row.dataset.id;
                        const starsInput = Array.from(row.querySelectorAll('.quick-pkg-stars')).find(el => el.dataset.id === id);
                        const valInput = Array.from(row.querySelectorAll('.quick-pkg-val')).find(el => el.dataset.id === id);
                        const starsVal = parseInt(starsInput?.value, 10);
                        const numVal = parseInt(valInput?.value, 10);
                        const targetPkg = updatedStarsPackages.find(p => p.id === id);
                        if (targetPkg) {
                            if (!isNaN(starsVal)) targetPkg.stars = starsVal;
                            if (!isNaN(numVal)) {
                                if (targetPkg.type === 'pro') {
                                    targetPkg.durationDays = numVal;
                                } else {
                                    targetPkg.points = numVal;
                                }
                            }
                        }
                    });
                }

                const rawAdminIds = document.getElementById('cfg-admin-telegram-ids')?.value || '';
                const parsedAdminIds = rawAdminIds.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);

                const inappLiunian = parseInt(document.getElementById('inapp-paid-liunian-points')?.value) || 20;
                const inappZiwei = parseInt(document.getElementById('inapp-paid-ziwei-points')?.value) || 20;
                const inappQiming = parseInt(document.getElementById('inapp-paid-qiming-points')?.value) || 30;
                const paidServices = {
                    ...(AppState.config?.paidServices || {}),
                    liunian: { ...(AppState.config?.paidServices?.liunian || {}), id: 'liunian', name: '流年大运', points: inappLiunian },
                    ziwei: { ...(AppState.config?.paidServices?.ziwei || {}), id: 'ziwei', name: '紫微斗数', points: inappZiwei },
                    qiming: { ...(AppState.config?.paidServices?.qiming || {}), id: 'qiming', name: '取名能手', points: inappQiming }
                };

                const res = await API.updateAdminConfig({
                    siteConfig: newSiteConfig,
                    fortuneTypeSettings: newSettings,
                    starsPackages: updatedStarsPackages,
                    adminConfig: {
                        adminTelegramIds: parsedAdminIds
                    },
                    paidServices: paidServices
                });

                saveParamsBtn.disabled = false;
                saveParamsBtn.innerHTML = origText;

                if (res && res.success) {
                    UI.showToast('✅ 全部价格与规则参数已成功保存并实时生效！', 3000);
                    if (window.Sound) window.Sound.playBell();
                    AppState.config = res.config;
                    const freshTypes = await API.getFortuneTypes();
                    AppState.fortuneTypes = freshTypes;
                    UI.renderCircleOrbit(freshTypes);
                    UI.renderGrid(freshTypes);
                    UI.renderAdminStarsEditor(res.config.starsPackages);
                } else {
                    UI.showToast('保存失败: ' + (res?.error || '请重试'));
                }
            });
        }

        // 新增 Stars 自定义套餐按钮
        const addStarsPkgBtn = document.getElementById("add-stars-pkg-btn");
        if (addStarsPkgBtn) {
            addStarsPkgBtn.addEventListener("click", () => {
                if (window.Sound) window.Sound.playClick();
                const starsWrap = document.getElementById("admin-stars-packages-editor");
                if (!starsWrap) return;

                const newId = "pkg_" + Date.now().toString(36);
                const newPkg = {
                    id: newId,
                    name: "新功德充值套餐",
                    stars: 30,
                    type: "points",
                    points: 300,
                    description: "畅享灵验求签，法缘深厚"
                };

                // 创建新 DOM 并插入到最下方
                const tempDiv = document.createElement("div");
                tempDiv.innerHTML = `
                    <div class="admin-pkg-card" data-id="${newPkg.id}" style="border-color: #10B981; animation: slideUpFade 0.3s ease;">
                        <div class="admin-pkg-header">
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <select class="admin-select-control cfg-pkg-type" data-id="${newPkg.id}" style="background: #1E1B2E; border: 1.5px solid #10B981; color: #34D399; font-size: 12px; font-weight: 700; padding: 4px 8px; border-radius: 8px;">
                                    <option value="points" selected>🪙 功德积分包</option>
                                    <option value="pro">👑 PRO 会员套餐</option>
                                </select>
                                <code class="admin-pkg-id" style="color: #34D399;">${newPkg.id} (新)</code>
                            </div>
                            <button type="button" class="admin-pkg-delete-btn" data-id="${newPkg.id}" title="删除此套餐">
                                🗑️ 删除此套餐
                            </button>
                        </div>
                        <div class="admin-pkg-row">
                            <label>套餐名称（前台显眼标题）：</label>
                            <input type="text" class="admin-input-control cfg-pkg-name" data-id="${newPkg.id}" value="${newPkg.name}" placeholder="例如：30天 PRO 尊享会员 / 100 功德积分" />
                        </div>
                        <div class="admin-pkg-grid-2">
                            <div class="admin-pkg-field">
                                <label>所需 Telegram Stars (⭐ 价格)：</label>
                                <input type="number" class="admin-input-control cfg-pkg-stars" data-id="${newPkg.id}" value="${newPkg.stars}" min="1" max="99999" placeholder="如 30" />
                            </div>
                            <div class="admin-pkg-field cfg-pkg-dynamic-field">
                                <label class="cfg-pkg-val-label">获得数值：到账功德积分（点）：</label>
                                <input type="number" class="admin-input-control cfg-pkg-dynamic-val" data-id="${newPkg.id}" value="${newPkg.points}" min="1" max="999999" placeholder="积分点数如 300" />
                            </div>
                        </div>
                        <div class="admin-pkg-row" style="margin-top: 8px;">
                            <label>套餐权益说明（副标题描述）：</label>
                            <input type="text" class="admin-input-control cfg-pkg-desc" data-id="${newPkg.id}" value="${newPkg.description}" placeholder="如：全签种解锁 + 每日20次求签额度" />
                        </div>
                    </div>
                `;

                const newCard = tempDiv.firstElementChild;
                starsWrap.appendChild(newCard);

                // 绑定新卡片的类型变化
                const selectEl = newCard.querySelector(".cfg-pkg-type");
                selectEl.addEventListener("change", () => {
                    const isProNow = selectEl.value === "pro";
                    const labelEl = newCard.querySelector(".cfg-pkg-val-label");
                    const inputEl = newCard.querySelector(".cfg-pkg-dynamic-val");
                    if (labelEl) labelEl.textContent = isProNow ? "获得数值：有效天数（天）：" : "获得数值：到账功德积分（点）：";
                    if (inputEl) inputEl.placeholder = isProNow ? "天数如 30" : "积分点数如 100";
                });

                // 绑定新卡片的删除
                newCard.querySelector(".admin-pkg-delete-btn").addEventListener("click", () => {
                    newCard.remove();
                });

                newCard.scrollIntoView({ behavior: "smooth", block: "center" });
                UI.showToast("✨ 已添加新套餐卡片，请修改数值和价格后点击保存！", 2500);
            });
        }

        // 保存 Stars 套餐
        const saveStarsCfgBtn = document.getElementById("save-stars-cfg-btn");
        if (saveStarsCfgBtn) {
            saveStarsCfgBtn.addEventListener("click", async () => {
                if (window.Sound) window.Sound.playClick();
                saveStarsCfgBtn.disabled = true;
                const origText = saveStarsCfgBtn.innerHTML;
                saveStarsCfgBtn.innerHTML = "⏳ 保存 Stars 套餐中...";

                const newPackages = [];

                document.querySelectorAll(".admin-pkg-card").forEach(card => {
                    const id = card.dataset.id;
                    const typeSelect = Array.from(card.querySelectorAll('.cfg-pkg-type')).find(el => el.dataset.id === id);
                    const nameInput = Array.from(card.querySelectorAll('.cfg-pkg-name')).find(el => el.dataset.id === id);
                    const starsInput = Array.from(card.querySelectorAll('.cfg-pkg-stars')).find(el => el.dataset.id === id);
                    const dynValInput = Array.from(card.querySelectorAll('.cfg-pkg-dynamic-val')).find(el => el.dataset.id === id);
                    const descInput = Array.from(card.querySelectorAll('.cfg-pkg-desc')).find(el => el.dataset.id === id);

                    const type = typeSelect?.value || "points";
                    const name = nameInput?.value?.trim() || "功德充值套餐";
                    const stars = parseInt(starsInput?.value, 10) || 10;
                    const dynVal = parseInt(dynValInput?.value, 10) || 10;
                    const desc = descInput?.value?.trim() || "";

                    const pkgItem = {
                        id,
                        name,
                        stars,
                        type,
                        description: desc
                    };

                    if (type === "pro") {
                        pkgItem.durationDays = dynVal;
                    } else {
                        pkgItem.points = dynVal;
                    }
                    newPackages.push(pkgItem);
                });

                const res = await API.updateAdminConfig({ starsPackages: newPackages });
                saveStarsCfgBtn.disabled = false;
                saveStarsCfgBtn.innerHTML = origText;

                if (res && res.success) {
                    UI.showToast("✅ Stars 定价与套餐设置已成功保存并实时生效！", 3000);
                    if (window.Sound) window.Sound.playBell();
                    AppState.config = res.config;
                    UI.renderAdminStarsEditor(res.config.starsPackages);
                } else {
                    UI.showToast("保存失败: " + (res?.error || "请重试"));
                }
            });
        }

        window.addEventListener('resize', () => {
            if (AppState.fortuneTypes.length > 0) {
                UI.renderCircleOrbit(AppState.fortuneTypes);
            }
        });

        if (tg) {
            tg.onEvent('backButtonClicked', () => {
                const active = document.querySelector('.screen.active');
                if (!active || active.id === 'selection-screen') {
                    tg.close();
                } else if (active.id === 'drawing-screen' || active.id === 'bwei-screen') {
                    UI.goHome();
                } else if (active.id === 'result-screen') {
                    UI.showScreen('drawing-screen');
                } else if (active.id === 'interpretation-screen') {
                    UI.showScreen('result-screen');
                }
            });
        }
    }

    // ==========================================
    // 🧬 SBTI 疯狂指数个性测试前端驱动模块
    // ==========================================
    const SBTIState = {
        questions: [],
        currentIndex: 0,
        answers: [],
        scores: {},
        userName: ''
    };

    function initSbtiModule() {
        const tabFortune = document.getElementById('tab-btn-fortune');
        const tabSbti = document.getElementById('tab-btn-sbti');
        const sbtiScreen = document.getElementById('sbti-screen');
        const startBtn = document.getElementById('sbti-start-btn');
        const retestBtn = document.getElementById('sbti-retest-btn');
        const shareBtn = document.getElementById('sbti-share-btn');
        const toFortuneBtn = document.getElementById('sbti-to-fortune-btn');

        function switchMode(mode) {
            if (mode === 'sbti') {
                tabFortune?.classList.remove('active');
                tabSbti?.classList.add('active');
                document.querySelectorAll('#app-main > .screen:not(#sbti-screen)').forEach(el => el.classList.remove('active'));
                sbtiScreen?.classList.add('active');
            } else {
                tabSbti?.classList.remove('active');
                tabFortune?.classList.add('active');
                sbtiScreen?.classList.remove('active');
                const current = document.getElementById(AppState.currentScreen) || document.getElementById('selection-screen');
                current?.classList.add('active');
                if (AppState.fortuneTypes && AppState.fortuneTypes.length > 0) {
                    setTimeout(() => UI.renderCircleOrbit(AppState.fortuneTypes), 30);
                }
            }
        }

        tabFortune?.addEventListener('click', () => switchMode('fortune'));
        tabSbti?.addEventListener('click', () => switchMode('sbti'));
        toFortuneBtn?.addEventListener('click', () => switchMode('fortune'));

        startBtn?.addEventListener('click', () => {
            const nameInput = document.getElementById('sbti-user-name');
            SBTIState.userName = (nameInput?.value || '').trim() || (AppState.tgUser ? AppState.tgUser.first_name : '求问缘主');
            startSbtiQuiz();
        });

        retestBtn?.addEventListener('click', () => {
            startSbtiQuiz();
        });

        shareBtn?.addEventListener('click', shareSbtiResult);

        // 打开应用默认停留在 SBTI 六维测试界面
        switchMode('sbti');
    }

    function startSbtiQuiz() {
        if (!window.SBTIData) {
            UI.showToast('题库加载中，请稍候...', 2000);
            return;
        }
        SBTIState.questions = window.SBTIData.getRandomQuestions ? window.SBTIData.getRandomQuestions(6) : window.SBTIData.ALL_QUESTIONS.slice(0, 6);
        SBTIState.currentIndex = 0;
        SBTIState.answers = [];
        SBTIState.scores = { apathy: 0, ego: 0, chaos: 0, grind: 0, vibe: 0, lore: 0 };

        document.getElementById('sbti-view-home')?.classList.add('hidden');
        document.getElementById('sbti-view-result')?.classList.add('hidden');
        document.getElementById('sbti-view-quiz')?.classList.remove('hidden');

        renderSbtiQuestion();
    }

    function renderSbtiQuestion() {
        const q = SBTIState.questions[SBTIState.currentIndex];
        if (!q) return;

        const total = SBTIState.questions.length;
        const current = SBTIState.currentIndex + 1;
        
        const fill = document.getElementById('sbti-progress-fill');
        if (fill) fill.style.width = `${(current / total) * 100}%`;
        const label = document.getElementById('sbti-step-label');
        if (label) label.textContent = `第 ${current}/${total} 题`;

        const qText = document.getElementById('sbti-question-text');
        if (qText) qText.textContent = q.text || q.question || '';

        const optList = document.getElementById('sbti-options-list');
        if (optList) {
            optList.innerHTML = q.options.map((opt, idx) => {
                const letter = String.fromCharCode(65 + idx);
                return `
                    <div class="sbti-option-item" data-idx="${idx}">
                        <span class="sbti-opt-letter">${letter}</span>
                        <span class="sbti-opt-text">${opt.text}</span>
                    </div>
                `;
            }).join('');

            optList.querySelectorAll('.sbti-option-item').forEach(btn => {
                btn.addEventListener('click', () => {
                    const optIdx = parseInt(btn.dataset.idx, 10);
                    handleSbtiAnswer(optIdx);
                });
            });
        }
    }

    function handleSbtiAnswer(optIdx) {
        const q = SBTIState.questions[SBTIState.currentIndex];
        const chosen = q.options[optIdx];
        SBTIState.answers.push(chosen);

        if (chosen && chosen.score && typeof chosen.score === 'object') {
            for (const [dim, pts] of Object.entries(chosen.score)) {
                SBTIState.scores[dim] = Math.min(10, (SBTIState.scores[dim] || 0) + (Number(pts) || 0));
            }
        } else if (typeof chosen?.score === 'number') {
            const dim = q.dim || 'apathy';
            SBTIState.scores[dim] = Math.min(10, (SBTIState.scores[dim] || 0) + chosen.score);
        }

        SBTIState.currentIndex++;
        if (SBTIState.currentIndex < SBTIState.questions.length) {
            renderSbtiQuestion();
        } else {
            finishSbtiQuiz();
        }
    }

    function finishSbtiQuiz() {
        document.getElementById('sbti-view-quiz')?.classList.add('hidden');
        document.getElementById('sbti-view-result')?.classList.remove('hidden');

        const result = window.SBTIData.buildResult(SBTIState.scores, SBTIState.userName);
        
        const iconEl = document.getElementById('sbti-result-icon');
        if (iconEl) iconEl.textContent = result.madnessEmoji || '🧬';
        const badgeCn = document.getElementById('sbti-result-badge-cn');
        if (badgeCn) badgeCn.textContent = `${result.labelCn} · ${result.madnessLevel}`;
        const badgeEn = document.getElementById('sbti-result-badge-en');
        if (badgeEn) badgeEn.textContent = result.labelEn;

        const userEl = document.getElementById('sbti-result-user');
        if (userEl) userEl.textContent = `缘主：${result.name} · 专属命理疯狂档案`;

        const barsEl = document.getElementById('sbti-score-bars');
        if (barsEl) {
            barsEl.innerHTML = result.bars.map(b => `
                <div class="sbti-bar-item">
                    <span class="sbti-bar-label">${b.emoji} ${b.cn}</span>
                    <div class="sbti-bar-track">
                        <div class="sbti-bar-val" style="width: ${b.pct}%; background: ${b.color};"></div>
                    </div>
                    <span class="sbti-bar-num">${b.pct}%</span>
                </div>
            `).join('');
        }

        const totalEl = document.getElementById('sbti-total-score');
        if (totalEl) totalEl.textContent = `⚡ 综合疯狂指数：${result.percentScore}% · 六维总分 ${result.sixDimTotal}`;

        const diagEl = document.getElementById('sbti-diagnosis-text');
        if (diagEl) diagEl.textContent = result.aiReport;

        try {
            fetch('/api/sbti/analyze', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    scores: SBTIState.scores,
                    name: SBTIState.userName,
                    userId: AppState.tgUser ? AppState.tgUser.id : null
                })
            }).catch(err => console.log('SBTI sync info:', err.message));
        } catch(e) {}
    }

    async function shareSbtiResult() {
        const card = document.getElementById('sbti-result-card');
        if (!card || typeof html2canvas === 'undefined') {
            UI.showToast('海报生成模块准备中...', 2000);
            return;
        }
        UI.showToast('🖼️ 正在绘制你的专属画像海报...', 2000);
        try {
            const canvas = await html2canvas(card, {
                scale: 2,
                backgroundColor: '#12122a',
                useCORS: true
            });
            const dataUrl = canvas.toDataURL('image/png');
            const totalScoreText = document.getElementById('sbti-total-score')?.textContent || '';
            const personalityTitle = document.getElementById('sbti-personality-title')?.textContent || 'SBTI 2026 精神特质';
            const shareText = `🧬【SBTI 2026 · 疯狂指数个性测试】\n缘主：${SBTIState.userName || '求问缘主'}\n🏷️ 特质：${personalityTitle}\n${totalScoreText}\n速来测测你的发疯浓度与躺平指数！✨`;

            UI.showShareChooser({
                title: 'SBTI 疯狂指数画像 · ' + personalityTitle,
                text: shareText,
                imgDataUrl: dataUrl,
                fileName: `SBTI_疯狂指数画像_${Date.now()}.png`,
                onSaveAlbum: () => {
                    const a = document.createElement('a');
                    a.download = `SBTI_疯狂指数画像_${Date.now()}.png`;
                    a.href = dataUrl;
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(() => document.body.removeChild(a), 2000);
                    UI.showToast('💾 专属画像已保存至本地相册 / 下载目录！');
                }
            });
        } catch(err) {
            UI.showToast('生成海报失败: ' + err.message, 2500);
        }
    }

    async function init() {
        initTelegram();
        bindEvents();
        initSbtiModule();

        // 1. 加载系统配置并应用
        const config = await API.getConfig();
        if (config) {
            UI.applyConfigToDOM(config);
        }

        // 2. 加载用户信息与额度
        await API.getUserProfile();

        // 3. 加载签种并渲染星轨与网格
        const types = await API.getFortuneTypes();
        AppState.fortuneTypes = types;
        UI.renderCircleOrbit(types);
        UI.renderGrid(types);

        try {
            const savedView = localStorage.getItem('ai_chouqian_view_pref');
            if (savedView === 'grid') {
                UI.switchView('grid');
            }
        } catch (e) {}
    }

    
        // 顶部品牌 3 连击便捷呼出管理员面板彩蛋（仅限指定管理员响应）
        let brandClickCount = 0;
        let brandClickTimer = null;
        const brandRow = document.querySelector('.header-brand-row');
        if (brandRow) {
            brandRow.style.cursor = 'pointer';
            brandRow.addEventListener('click', () => {
                if (!AppState.isAdmin) return; // 严格限制：非指定管理员完全不响应
                brandClickCount++;
                if (brandClickTimer) clearTimeout(brandClickTimer);
                if (brandClickCount >= 3) {
                    brandClickCount = 0;
                    UI.showAdminModal();
                    UI.showToast('🛠️ 已开启灵机管理控制台', 2000);
                } else {
                    brandClickTimer = setTimeout(() => {
                        brandClickCount = 0;
                    }, 800);
                }
            });
        }

    
    // 暴露全局调试对象与彩蛋便捷呼出
    window.AppState = AppState;
    window.UI = UI;
    window.API = API;

    document.addEventListener('DOMContentLoaded', init);
})();
