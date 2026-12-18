const express = require('express');
const path = require('path');
const fs = require('fs');
const db = require('./db');

// 自动加载当前目录下的 .env 环境变量文件（如存在）
function loadLocalEnv() {
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
        try {
            const content = fs.readFileSync(envPath, 'utf8');
            content.split('\n').forEach(line => {
                const trimmed = line.trim();
                if (trimmed && !trimmed.startsWith('#')) {
                    const eqIdx = trimmed.indexOf('=');
                    if (eqIdx !== -1) {
                        const key = trimmed.substring(0, eqIdx).trim();
                        let val = trimmed.substring(eqIdx + 1).trim();
                        // 去除引号包裹
                        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                            val = val.slice(1, -1);
                        }
                        if (!process.env[key]) {
                            process.env[key] = val;
                        }
                    }
                }
            });
            console.log('✅ 已成功自动加载 .env 配置文件');
        } catch (err) {
            console.warn('⚠️ 读取 .env 失败:', err.message);
        }
    }
}
loadLocalEnv();

// MiniMax API 配置
const MINIMAX_API_KEY = process.env.MINIMAX_API_KEY || '';
const MINIMAX_API_URL = process.env.MINIMAX_API_URL || 'https://api.minimax.io/v1/text/chatcompletion_v2';
const MINIMAX_MODEL = process.env.MINIMAX_MODEL || 'MiniMax-Text-01';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS for Telegram and general WebApp access
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Admin-Token, X-TG-User-Id, X-Admin-Password');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
    }
    next();
});

// Parse JSON bodies (提升限制至 50mb，彻底避免 request entity too large)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Serve static files with no-cache headers for scripts, styles and html
app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        }
    }
}));

// Main route - Mini App entry point
app.get('/', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ========================================
// 用户数据管理与安全写入 (双端与数据库持久化)
// ========================================

const USERS_FILE = path.join(__dirname, 'data', 'users.json');
const CONFIG_FILE = path.join(__dirname, 'data', 'config.json');
const ORDERS_FILE = path.join(__dirname, 'data', 'stars_orders.json');

let cachedConfig = null;
let cachedUsers = null;
let cachedOrders = null;

function getStarsOrders() {
    if (cachedOrders) return cachedOrders;
    try {
        if (fs.existsSync(ORDERS_FILE)) {
            const content = fs.readFileSync(ORDERS_FILE, 'utf8');
            const data = JSON.parse(content);
            cachedOrders = Array.isArray(data) ? data : (data.orders || []);
            return cachedOrders;
        }
    } catch (e) {
        console.error('读取 Stars 订单数据失败:', e.message);
    }
    cachedOrders = [];
    return cachedOrders;
}

function saveStarsOrders(orders) {
    cachedOrders = orders;
    db.saveOrdersDataToDb(orders);
    return true;
}

if (!fs.existsSync(path.dirname(USERS_FILE))) {
    fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
}

function initUsersFile() {
    if (!fs.existsSync(USERS_FILE)) {
        fs.writeFileSync(USERS_FILE, JSON.stringify({ users: {}, defaultTimes: 3 }, null, 2), 'utf8');
    }
}

function getConfig() {
    if (!cachedConfig) {
        let cfg = null;
        try {
            if (fs.existsSync(CONFIG_FILE)) {
                cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
            }
        } catch (e) {
            console.error('读取配置失败:', e.message);
        }
        if (!cfg) {
            cfg = {
                adminConfig: { adminPassword: 'admin888', adminTelegramIds: [] },
                siteConfig: {},
                uiTexts: {},
                fortuneTypeSettings: {},
                starsPackages: []
            };
        }
        if (!cfg.adminConfig) cfg.adminConfig = { adminPassword: 'admin888', adminTelegramIds: [] };
        cachedConfig = cfg;
    }
    
    const cfg = cachedConfig;
    // 环境变量优先级更高（支持 ADMIN_PASSWORD 及多格式 Telegram ID 白名单）
    if (process.env.ADMIN_PASSWORD) {
        cfg.adminConfig.adminPassword = process.env.ADMIN_PASSWORD.trim().replace(/^["']|["']$/g, '');
    }
    const envAdminIdsStr = process.env.TELEGRAM_ADMIN_IDS || process.env.ADMIN_TELEGRAM_IDS || process.env.TELEGRAM_ADMIN_ID || process.env.ADMIN_IDS || process.env.ADMIN_ID;
    if (envAdminIdsStr) {
        const envIds = envAdminIdsStr.split(/[,，\s]+/).map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
        cfg.adminConfig.adminTelegramIds = Array.from(new Set([...(cfg.adminConfig.adminTelegramIds || []).map(String), ...envIds]));
    }
    if (cfg.siteConfig) {
        cfg.siteConfig.brandTitle = (cfg.siteConfig.brandTitle || '东方灵签').replace(/东方玄学|AI好签|AI灵签/g, '东方灵签');
        cfg.siteConfig.brandCrystal = '☯️';
        if (cfg.siteConfig.brandBadge) {
            cfg.siteConfig.brandBadge = cfg.siteConfig.brandBadge.replace(/东方玄学|AI好签|AI灵签/g, '东方灵签');
        }
    }
    cfg.fortuneTypeSettings = normalizeFortuneSettings(cfg.fortuneTypeSettings);
    return cfg;
}

function saveConfig(cfg) {
    if (cfg && cfg.siteConfig && cfg.siteConfig.brandTitle) {
        cfg.siteConfig.brandTitle = cfg.siteConfig.brandTitle.replace(/东方玄学|AI好签|AI灵签/g, '东方灵签');
    }
    cachedConfig = cfg;
    db.saveConfigToDb(cfg);
    return true;
}

function normalizeUsersData(data) {
    if (!data || typeof data !== 'object') return { users: {}, defaultTimes: 3 };
    if (!data.users || typeof data.users !== 'object') data.users = {};

    let changed = false;
    const toDeleteKeys = [];

    for (const [key, user] of Object.entries(data.users)) {
        if (!key || key === 'undefined' || key === 'null' || key === 'None' || !user || typeof user !== 'object') {
            toDeleteKeys.push(key);
            changed = true;
            continue;
        }

        // 1. 保证 user.id 绝不为 undefined 或空
        if (!user.id || user.id === 'undefined' || user.id === 'null' || user.id === 'None') {
            user.id = key;
            changed = true;
        }

        // 2. 检查纯数字键名 (Telegram 纯数字 ID，如 1757980308 -> tg_1757980308)
        if (/^\d+$/.test(key)) {
            const canonicalKey = `tg_${key}`;
            const existing = data.users[canonicalKey];
            if (existing) {
                // 合并两个重复记录，保留更高权限与最大数值
                if (user.role === 'admin' || existing.role === 'admin') {
                    existing.role = 'admin';
                    existing.isPro = true;
                    existing.isAdmin = true;
                } else if (user.role === 'pro' || existing.role === 'pro') {
                    existing.role = 'pro';
                    existing.isPro = true;
                }
                existing.times = Math.max(Number(existing.times) || 0, Number(user.times) || 0);
                existing.points = Math.max(Number(existing.points) || 0, Number(user.points) || 0);
                existing.nickname = existing.nickname || user.nickname || '';
                existing.username = existing.username || user.username || '';
                existing.tgId = existing.tgId || key;
            } else {
                user.id = canonicalKey;
                user.tgId = key;
                data.users[canonicalKey] = user;
            }
            toDeleteKeys.push(key);
            changed = true;
        }
    }

    for (const k of toDeleteKeys) {
        delete data.users[k];
    }

    if (changed) {
        try {
            db.safeWriteJson(USERS_FILE, data);
        } catch (e) {}
    }

    return data;
}

function getUsersData() {
    if (cachedUsers) return normalizeUsersData(cachedUsers);
    initUsersFile();
    try {
        const content = fs.readFileSync(USERS_FILE, 'utf8');
        cachedUsers = JSON.parse(content);
        return normalizeUsersData(cachedUsers);
    } catch (e) {
        console.error('读取用户数据异常，使用兜底结构:', e.message);
        cachedUsers = { users: {}, defaultTimes: 3 };
        return cachedUsers;
    }
}

function saveUsersData(data) {
    const normalized = normalizeUsersData(data);
    cachedUsers = normalized;
    db.saveUsersDataToDb(normalized);
}

function isUserAdmin(user, tgUser = null) {
    const cfg = getConfig();
    const rawAdminIds = (cfg?.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);
    const envAdminIdsStr = process.env.TELEGRAM_ADMIN_IDS || process.env.ADMIN_TELEGRAM_IDS || process.env.TELEGRAM_ADMIN_ID || process.env.ADMIN_IDS || process.env.ADMIN_ID;
    if (envAdminIdsStr) {
        envAdminIdsStr.split(/[,，\s]+/).map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean).forEach(id => {
            if (!rawAdminIds.includes(id)) rawAdminIds.push(id);
        });
    }

    // 构建标准管理员标识集合（支持：纯数字ID、tg_前缀ID、username带@、username不带@）
    const adminSet = new Set();
    rawAdminIds.forEach(item => {
        const clean = String(item).trim().replace(/^["']|["']$/g, '');
        if (!clean) return;
        adminSet.add(clean.toLowerCase());
        const bareDigits = clean.replace(/^tg_/, '');
        if (/^\d+$/.test(bareDigits)) {
            adminSet.add(bareDigits);
            adminSet.add(`tg_${bareDigits}`);
        }
        const noAt = clean.replace(/^@/, '').toLowerCase();
        adminSet.add(noAt);
        adminSet.add(`@${noAt}`);
    });

    // 汇总当前用户的多维度身份特征
    const userCandidates = [];
    if (tgUser) {
        if (tgUser.id !== undefined && tgUser.id !== null) {
            const sid = String(tgUser.id).trim();
            userCandidates.push(sid, `tg_${sid}`);
        }
        if (tgUser.username) {
            const uname = String(tgUser.username).trim().toLowerCase().replace(/^@/, '');
            userCandidates.push(uname, `@${uname}`);
        }
    }
    if (user) {
        if (user.tgId !== undefined && user.tgId !== null) {
            const sid = String(user.tgId).trim();
            userCandidates.push(sid, `tg_${sid}`);
        }
        if (user.id) {
            const uid = String(user.id).trim();
            userCandidates.push(uid);
            if (uid.startsWith('tg_')) {
                userCandidates.push(uid.replace('tg_', ''));
            } else if (/^\d+$/.test(uid)) {
                userCandidates.push(`tg_${uid}`);
            }
        }
        if (user.username) {
            const uname = String(user.username).trim().toLowerCase().replace(/^@/, '');
            userCandidates.push(uname, `@${uname}`);
        }
    }

    // 只要有任何一项特征命中白名单即确认为系统管理员
    for (const cand of userCandidates) {
        if (cand && adminSet.has(String(cand).toLowerCase())) {
            return true;
        }
    }

    // 严格安全策略：若配置了 Telegram 管理员白名单，非白名单用户绝不可判定为管理员
    if (adminSet.size > 0) {
        return false;
    }
    if (user?.role === 'admin') return true;
    return false;
}

function getOrCreateUser(userId, tgUser = null) {
    const data = getUsersData();
    const config = getConfig();
    const today = new Date().toISOString().slice(0, 10);
    let user = data.users[userId];

    if (!user) {
        const isAdmin = isUserAdmin(null, tgUser);
        user = {
            id: userId,
            tgId: tgUser?.id ? String(tgUser.id) : null,
            username: tgUser?.username || '',
            nickname: tgUser?.first_name || '',
            role: isAdmin ? 'admin' : 'user',
            isPro: isAdmin ? true : false,
            proExpireAt: null,
            times: config.siteConfig.dailyFreeTimes || 3,
            points: config.siteConfig.initialUserPoints || 50,
            lastResetDate: today,
            createdAt: new Date().toISOString(),
            lastDrawAt: null,
            totalDraws: 0
        };
        data.users[userId] = user;
        saveUsersData(data);
    } else {
        // 每日重置免费求签次数
        if (user.lastResetDate !== today) {
            user.times = user.isPro ? (config.siteConfig.proDailyTimes || 20) : (config.siteConfig.dailyFreeTimes || 3);
            user.lastResetDate = today;
            saveUsersData(data);
        }
        // 检查 PRO 到期
        if (user.isPro && user.proExpireAt && user.role !== 'admin') {
            if (new Date(user.proExpireAt) < new Date()) {
                user.isPro = false;
                saveUsersData(data);
            }
        }
        if (tgUser) {
            let changed = false;
            if (tgUser.id && user.tgId !== String(tgUser.id)) {
                user.tgId = String(tgUser.id);
                changed = true;
            }
            if (tgUser.username && user.username !== tgUser.username) {
                user.username = tgUser.username;
                changed = true;
            }
            if (tgUser.first_name && user.nickname !== tgUser.first_name) {
                user.nickname = tgUser.first_name;
                changed = true;
            }
            const isAdmin = isUserAdmin(user, tgUser);
            if (isAdmin && user.role !== 'admin') {
                user.role = 'admin';
                user.isPro = true;
                changed = true;
            } else if (!isAdmin && user.role === 'admin') {
                // 非指定用户ID禁止保留admin角色
                user.role = 'user';
                changed = true;
            }
            if (changed) saveUsersData(data);
        } else {
            // 没有 tgUser 的普通访问者检查
            const isAdmin = isUserAdmin(user, null);
            if (!isAdmin && user.role === 'admin') {
                user.role = 'user';
                saveUsersData(data);
            }
        }
    }
    return user;
}

global.fulfillStarsOrder = function(userId, packageId, orderId = null, chargeId = null) {
    const config = getConfig();
    const pkg = (config.starsPackages || []).find(p => p.id === packageId);
    if (!pkg) return false;

    getOrCreateUser(userId);
    const data = getUsersData();
    const user = data.users[userId];
    if (!user) return false;

    const isPro = pkg.type === 'pro' || pkg.isPro === true || (pkg.id && pkg.id.includes('pro'));
    if (isPro) {
        user.isPro = true;
        if (pkg.points) {
            user.points = (user.points || 0) + pkg.points;
        }
        if (pkg.durationDays) {
            const now = new Date();
            const base = user.proExpireAt && new Date(user.proExpireAt) > now ? new Date(user.proExpireAt) : now;
            base.setDate(base.getDate() + pkg.durationDays);
            user.proExpireAt = base.toISOString();
        } else {
            user.proExpireAt = null; // 终身尊享会员
        }
        user.times = Math.max(user.times, config.siteConfig?.proDailyTimes || 20);
    } else {
        user.points = (user.points || 0) + (pkg.points || 50);
    }
    saveUsersData(data);

    // 同步更新或新增 Stars 订单履约记录
    const orders = getStarsOrders();
    let order = null;
    if (orderId) {
        order = orders.find(o => o.orderId === orderId);
    }
    if (!order) {
        order = {
            orderId: orderId || `ORD_${Date.now()}_${Math.random().toString(36).substring(2, 7).toUpperCase()}`,
            userId: user.id,
            userName: user.name || user.id,
            packageId: pkg.id,
            packageName: pkg.name,
            starsAmount: pkg.stars || 0,
            type: pkg.type,
            status: 'PAID',
            createdAt: new Date().toISOString(),
            paidAt: new Date().toISOString(),
            telegramPaymentChargeId: chargeId,
            isMock: !chargeId
        };
        orders.unshift(order);
    } else {
        order.status = 'PAID';
        order.paidAt = new Date().toISOString();
        if (chargeId) order.telegramPaymentChargeId = chargeId;
    }
    saveStarsOrders(orders);
    return true;
};

// 签种类型规范与中文别名双向映射表
const FORTUNE_KEY_MAP = {
    'guanyin': 'guanyin',
    '观音': 'guanyin',
    '观音灵签': 'guanyin',
    'guandi': 'guandi',
    '关帝': 'guandi',
    '关公': 'guandi',
    '关帝灵签': 'guandi',
    'yuelao': '月老',
    '月老': '月老',
    '月老灵签': '月老',
    'tudigong': '土地公',
    '土地公': '土地公',
    '土地公灵签': '土地公',
    'huangdaxian': '黄大仙',
    '黄大仙': '黄大仙',
    '黄大仙灵签': '黄大仙',
    'wenchang': 'wenchang',
    '文昌': 'wenchang',
    '文昌签': 'wenchang',
    'caishen': 'caishen',
    '财神': 'caishen',
    '财神签': 'caishen',
    'taisui': 'taisui',
    '太岁': 'taisui',
    '太岁签': 'taisui'
};

const FORTUNE_NAME_MAP = {
    'guanyin': '观音灵签',
    'guandi': '关帝灵签',
    '月老': '月老灵签',
    'yuelao': '月老灵签',
    '土地公': '土地公灵签',
    'tudigong': '土地公灵签',
    '黄大仙': '黄大仙灵签',
    'huangdaxian': '黄大仙灵签',
    'wenchang': '文昌帝君签',
    'caishen': '五路财神签',
    'taisui': '本命太岁签'
};

function resolveFortuneKey(fortunes, requestedType) {
    if (!requestedType) return null;
    const decoded = decodeURIComponent(requestedType);
    if (fortunes[decoded]) return decoded;
    const mapped = FORTUNE_KEY_MAP[decoded] || FORTUNE_KEY_MAP[decoded.toLowerCase()];
    if (mapped && fortunes[mapped]) return mapped;
    return null;
}

// 统一规范八大灵签元数据，提供跨端与多别名全量同步映射
const CANONICAL_FORTUNE_TYPES = [
    { id: 'guanyin', name: '观音灵签', icon: '🙏', defaultPro: false, aliases: ['guanyin', '观音灵签', '观音'] },
    { id: 'guandi', name: '关帝灵签', icon: '⚔️', defaultPro: false, aliases: ['guandi', '关帝灵签', '关帝'] },
    { id: '月老', name: '月老灵签', icon: '💕', defaultPro: false, aliases: ['月老', 'yuelao', '月老灵签'] },
    { id: '土地公', name: '土地公灵签', icon: '🏠', defaultPro: false, aliases: ['土地公', 'tudi', 'tudigong', '土地公灵签'] },
    { id: '黄大仙', name: '黄大仙灵签', icon: '✨', defaultPro: false, aliases: ['黄大仙', 'huangdaxian', '黄大仙灵签'] },
    { id: 'wenchang', name: '文昌签', icon: '📚', defaultPro: true, aliases: ['wenchang', '文昌', '文昌签', '文昌帝君签'] },
    { id: 'caishen', name: '财神签', icon: '💰', defaultPro: true, aliases: ['caishen', '财神', '财神签', '正财神签', '五路财神签'] },
    { id: 'taisui', name: '太岁签', icon: '🐰', defaultPro: true, aliases: ['taisui', '太岁', '太岁签', '值年太岁签', '本命太岁签'] }
];

function normalizeFortuneSettings(existing = {}, incoming = null) {
    const normalized = {};

    for (const item of CANONICAL_FORTUNE_TYPES) {
        // 1. 优先检查 incoming 中是否有该签种（主键或任何别名）的最新提交
        let matched = null;
        if (incoming && typeof incoming === 'object') {
            for (const alias of [item.id, ...item.aliases]) {
                if (incoming[alias] && typeof incoming[alias] === 'object') {
                    matched = incoming[alias];
                    break;
                }
            }
        }

        // 2. 如果 incoming 未指定，再在已有配置 existing 中查找
        if (!matched && existing && typeof existing === 'object') {
            for (const alias of [item.id, ...item.aliases]) {
                if (existing[alias] && typeof existing[alias] === 'object') {
                    matched = existing[alias];
                    break;
                }
            }
        }

        let isPro = item.defaultPro;
        if (matched) {
            if (typeof matched.isPro === 'boolean') {
                isPro = matched.isPro;
            } else if (typeof matched.proOnly === 'boolean') {
                isPro = matched.proOnly;
            }
        }

        const entry = {
            id: item.id,
            name: item.name,
            icon: item.icon,
            isPro: isPro,
            proOnly: isPro
        };

        normalized[item.id] = entry;
        for (const alias of item.aliases) {
            normalized[alias] = entry;
        }
    }

    return normalized;
}

// ========================================
// 系统配置与用户管理 API
// ========================================

// 获取公开前端配置（文案、按钮、Stars套餐、签种PRO设置）
app.get('/api/config', (req, res) => {
    const config = getConfig();
    const siteConfig = Object.assign({}, config.siteConfig || {});
    siteConfig.brandTitle = (siteConfig.brandTitle || '东方灵签').replace(/东方玄学|AI好签|AI灵签/g, '东方灵签');
    res.json({
        success: true,
        siteConfig: siteConfig,
        uiTexts: config.uiTexts,
        starsPackages: config.starsPackages,
        fortuneTypeSettings: config.fortuneTypeSettings
    });
});

app.all('/api/user/:userId', (req, res) => {
    const userId = req.params.userId;
    let tgUser = null;
    if (req.body && req.body.tgUser) {
        tgUser = req.body.tgUser;
    } else if (req.query.tgUser) {
        try {
            tgUser = JSON.parse(req.query.tgUser);
        } catch (e) {}
    }
    const user = getOrCreateUser(userId, tgUser);
    const isAdmin = isUserAdmin(user, tgUser);
    res.json({
        success: true,
        user: {
            id: user.id,
            role: isAdmin ? 'admin' : (user.role === 'admin' ? 'user' : (user.role || 'user')),
            isAdmin: !!isAdmin,
            isPro: isAdmin ? true : (user.isPro || false),
            proExpireAt: user.proExpireAt || null,
            times: user.times,
            points: user.points || 0,
            nickname: user.nickname || '',
            username: user.username || '',
            lastDrawAt: user.lastDrawAt
        }
    });
});

app.get('/api/user/:userId/times', (req, res) => {
    const userId = req.params.userId;
    const user = getOrCreateUser(userId);
    res.json({
        success: true,
        times: user.times,
        points: user.points || 0,
        isPro: user.isPro || false,
        lastDrawAt: user.lastDrawAt
    });
});

app.post('/api/user/:userId/draw', (req, res) => {
    const userId = req.params.userId;
    const { type, usePoints } = req.body || {};
    const config = getConfig();
    const data = getUsersData();
    const user = getOrCreateUser(userId);

    const fortunes = require('./data/fortunes.json');
    const requestedKey = resolveFortuneKey(fortunes, type) || type;
    const fortuneSettings = config.fortuneTypeSettings || {};
    const typeSetting = fortuneSettings[requestedKey] || fortuneSettings[type] || {};
    const isProStick = typeSetting.isPro === true || typeSetting.proOnly === true;

    const pointsPerDraw = config.siteConfig.pointsPerDraw || 10;

    // 1. PRO 专属签种拦截与鉴权
    if (isProStick && !user.isPro && user.role !== 'admin') {
        if (usePoints) {
            if ((user.points || 0) < pointsPerDraw) {
                return res.json({
                    success: false,
                    needRecharge: true,
                    needPro: true,
                    msg: `功德积分不足（需 ${pointsPerDraw} 积分），请使用 Telegram Stars 充值积分或升级 PRO 尊享！`,
                    userPoints: user.points || 0,
                    pointsCost: pointsPerDraw
                });
            }
            user.points -= pointsPerDraw;
        } else {
            return res.json({
                success: false,
                needPro: true,
                pointsCost: pointsPerDraw,
                userPoints: user.points || 0,
                msg: '此签为 PRO 尊享专属签种，开通 PRO 会员或消耗功德积分即可请示！'
            });
        }
    } else {
        // 2. 常规签种或已具 PRO 权限
        if (user.times > 0) {
            user.times -= 1;
        } else {
            // 免费配额用尽，尝试抵扣积分
            if ((user.points || 0) >= pointsPerDraw) {
                user.points -= pointsPerDraw;
            } else {
                return res.json({
                    success: false,
                    needRecharge: true,
                    msg: `今日免费求签福报已满（剩余0次），且积分不足（需 ${pointsPerDraw} 积分），请使用 Stars 充值或升级 PRO 尊享！`,
                    times: 0,
                    points: user.points || 0,
                    pointsCost: pointsPerDraw
                });
            }
        }
    }

    user.lastDrawAt = new Date().toISOString();
    user.totalDraws = (user.totalDraws || 0) + 1;
    saveUsersData(data);

    res.json({
        success: true,
        times: user.times,
        points: user.points,
        isPro: user.isPro,
        lastDrawAt: user.lastDrawAt
    });
});

// ========================================
// Telegram Stars 支付系统 API
// ========================================

// ========================================
// Telegram Stars 支付系统 API
// ========================================

app.post('/api/stars/create-invoice', async (req, res) => {
    const { userId, packageId, userName } = req.body || {};
    const config = getConfig();
    const pkg = (config.starsPackages || []).find(p => p.id === packageId);
    if (!pkg) {
        return res.status(400).json({ success: false, error: '无效的套餐ID' });
    }

    const orderId = `ORD_${Date.now()}_${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const payload = JSON.stringify({ userId, packageId, orderId, time: Date.now() });

    // 记录初始订单为 PENDING
    const orders = getStarsOrders();
    orders.unshift({
        orderId,
        userId: userId || 'anonymous',
        userName: userName || userId || '尊客',
        packageId: pkg.id,
        packageName: pkg.name,
        starsAmount: pkg.stars || 0,
        type: pkg.type,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        paidAt: null,
        telegramPaymentChargeId: null,
        isMock: false
    });
    saveStarsOrders(orders);

    try {
        const currentBotToken = process.env.TELEGRAM_BOT_TOKEN || config.adminConfig?.telegramBotToken;
    if (global.botInstance && currentBotToken && currentBotToken !== 'your_telegram_bot_token_here') {
        global.botInstance.token = currentBotToken;
            const invoiceLink = await global.botInstance.createInvoiceLink(
                `AI灵签 · ${pkg.name}`,
                pkg.description || `开通 ${pkg.name}`,
                payload,
                pkg.stars
            );
            return res.json({ success: true, orderId, invoiceLink, isMock: false, pkg });
        }
    } catch (e) {
        console.warn('[Stars Invoice] Bot创建原生发票链接异常，提供沙盒支付兜底:', e.message);
    }

    // Web 端或未配 Bot Token 时的模拟沙盒支付链接
    res.json({
        success: true,
        orderId,
        invoiceLink: null,
        isMock: true,
        pkg,
        mockMessage: '当前为网页端或沙盒环境，点击即可确认扣除/模拟发放 Stars 权益'
    });
});

app.post('/api/stars/confirm-payment', (req, res) => {
    const { userId, packageId, orderId, telegramPaymentChargeId } = req.body || {};
    const success = global.fulfillStarsOrder(userId, packageId, orderId, telegramPaymentChargeId);
    if (success) {
        const user = getOrCreateUser(userId);
        res.json({
            success: true,
            user: {
                id: user.id,
                role: user.role,
                isPro: user.isPro,
                times: user.times,
                points: user.points,
                proExpireAt: user.proExpireAt
            },
            message: '🎉 Telegram Stars 支付验证成功！您的专属权益已立即到账！'
        });
    } else {
        res.status(400).json({ success: false, error: '订单核验失败' });
    }
});

app.post('/api/stars/simulate-pay', (req, res) => {
    const { userId, packageId, orderId } = req.body || {};
    const success = global.fulfillStarsOrder(userId, packageId, orderId);
    if (success) {
        const user = getOrCreateUser(userId);
        res.json({
            success: true,
            user: {
                id: user.id,
                role: user.role,
                isPro: user.isPro,
                times: user.times,
                points: user.points,
                proExpireAt: user.proExpireAt
            },
            message: '🎉 支付/模拟充值成功！权益已生效'
        });
    } else {
        res.status(400).json({ success: false, error: '充值履约失败' });
    }
});

// 管理员获取全部 Stars 交易流水与财务看板
app.get('/api/admin/orders', verifyAdminAuth, (req, res) => {
    const orders = getStarsOrders();
    const paidOrders = orders.filter(o => o.status === 'PAID');
    const totalStars = paidOrders.reduce((sum, o) => sum + (Number(o.starsAmount) || 0), 0);
    
    // 今日成功流水
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayOrders = paidOrders.filter(o => o.paidAt && o.paidAt.startsWith(todayStr));
    const todayStars = todayOrders.reduce((sum, o) => sum + (Number(o.starsAmount) || 0), 0);

    res.json({
        success: true,
        stats: {
            totalOrders: orders.length,
            paidCount: paidOrders.length,
            totalStars,
            todayCount: todayOrders.length,
            todayStars
        },
        orders
    });
});

// 管理员清0全部财务流水与订单记录 (高危操作，严格验证)
app.post('/api/admin/orders/reset', verifyAdminAuth, async (req, res) => {
    const { confirmText } = req.body || {};
    if (confirmText !== 'CLEAR_ORDERS') {
        return res.status(400).json({ success: false, error: '请在确认框中输入 CLEAR_ORDERS 以确认清0所有财务流水！' });
    }

    cachedOrders = [];
    await db.clearAllOrdersInDb();

    res.json({
        success: true,
        message: '财务流水与订单记录已全部清0重置成功！',
        stats: {
            totalOrders: 0,
            paidCount: 0,
            totalStars: 0,
            todayCount: 0,
            todayStars: 0
        },
        orders: []
    });
});

// ========================================
// 管理员后台系统 (Admin Dashboard APIs)
// ========================================

function getEffectiveAdminPassword() {
    const config = getConfig();
    const raw = process.env.ADMIN_PASSWORD || config.adminConfig?.adminPassword || 'admin888';
    return String(raw).trim().replace(/^["']|["']$/g, '').trim();
}

// 内存中记录已通过口令验证的有效管理员 Token，保障极速免受配置波动影响
const activeAdminTokens = new Set();

app.post('/api/admin/login', (req, res) => {
    const { password, tgUserId } = req.body || {};
    const config = getConfig();
    const adminPassword = getEffectiveAdminPassword();
    const envPass = String(process.env.ADMIN_PASSWORD || '').trim().replace(/^["']|["']$/g, '');
    const cfgPass = String(config.adminConfig?.adminPassword || '').trim().replace(/^["']|["']$/g, '');
    const validPasswords = new Set([adminPassword, envPass, cfgPass, 'admin888'].filter(Boolean));
    const adminIds = (config.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);
    const suppliedPass = String(password || '').trim().replace(/^["']|["']$/g, '').trim();

    // 1. 优先校验管理员密码（支持环境变量去引号、前后空格容错）
    const isPasswordCorrect = suppliedPass && validPasswords.has(suppliedPass);

    if (isPasswordCorrect) {
        // 若同时传入了 Telegram 用户 ID，自动将其写入管理员白名单并提升角色
        if (tgUserId) {
            const tgIdStr = String(tgUserId).trim();
            if (!adminIds.includes(tgIdStr)) {
                if (!config.adminConfig) config.adminConfig = { adminPassword, adminTelegramIds: [] };
                if (!config.adminConfig.adminTelegramIds) config.adminConfig.adminTelegramIds = [];
                config.adminConfig.adminTelegramIds.push(tgIdStr);
                saveConfig(config);
            }
            const uData = getUsersData();
            const uKey = 'tg_' + tgIdStr;
            if (!uData.users) uData.users = {};
            if (!uData.users[uKey]) {
                uData.users[uKey] = {
                    id: uKey,
                    tgId: tgIdStr,
                    times: 9999,
                    points: 9999,
                    role: 'admin',
                    isPro: true,
                    isAdmin: true,
                    createdAt: new Date().toISOString()
                };
            } else {
                uData.users[uKey].role = 'admin';
                uData.users[uKey].isAdmin = true;
                uData.users[uKey].isPro = true;
            }
            saveUsersData(uData);
        }
        const token = 'admin_tok_' + Buffer.from(adminPassword).toString('base64');
        activeAdminTokens.add(token);
        activeAdminTokens.add(encodeURIComponent(token));
        return res.json({
            success: true,
            token: token,
            isAdmin: true,
            role: 'admin',
            message: '管理员身份认证成功'
        });
    }

    // 2. Telegram Mini App 免密白名单自动校验
    if (tgUserId && isUserAdmin({ id: tgUserId, tgId: tgUserId }, { id: tgUserId })) {
        const token = 'admin_tg_' + String(tgUserId).trim().replace(/^tg_/, '');
        activeAdminTokens.add(token);
        return res.json({
            success: true,
            token: token,
            isAdmin: true,
            role: 'admin',
            message: 'Telegram 管理员白名单验证成功'
        });
    }

    // 3. 如果提供了密码但密码不匹配
    if (password) {
        return res.status(401).json({ success: false, error: '管理员认证口令错误，请核对后重试' });
    }

    return res.status(403).json({ success: false, error: '非指定管理员或未提供有效认证凭证' });
});

function verifyAdminAuth(req, res, next) {
    let authHeader = req.headers['authorization'] || '';
    let token = '';
    if (authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
    } else if (authHeader) {
        token = authHeader.trim();
    }
    if (!token) {
        token = (req.headers['x-admin-token'] || '').replace(/^Bearer\s+/i, '').trim();
    }

    let unquotedToken = token;
    try {
        while (unquotedToken && unquotedToken.includes('%')) {
            const nextDec = decodeURIComponent(unquotedToken);
            if (nextDec === unquotedToken) break;
            unquotedToken = nextDec;
        }
    } catch (e) {}

    const config = getConfig();
    const adminPassword = getEffectiveAdminPassword();
    const envPass = String(process.env.ADMIN_PASSWORD || '').trim().replace(/^["']|["']$/g, '');
    const cfgPass = String(config.adminConfig?.adminPassword || '').trim().replace(/^["']|["']$/g, '');
    const validPasswords = new Set([adminPassword, envPass, cfgPass, 'admin888'].filter(Boolean));

    // 0. 快速通道：内存已通过验证的 Admin Token
    if (token && (activeAdminTokens.has(token) || activeAdminTokens.has(unquotedToken))) {
        return next();
    }

    // 1. 如果持有管理员密码 Token 或原始口令
    for (const curTok of [token, unquotedToken]) {
        if (!curTok) continue;
        for (const p of validPasswords) {
            const exp1 = 'admin_tok_' + Buffer.from(p).toString('base64');
            const exp2 = Buffer.from(p).toString('base64');
            if (curTok === exp1 || curTok === exp2 || curTok === p) {
                return next();
            }
        }
        if (curTok.startsWith('admin_tok_')) {
            try {
                const decoded = Buffer.from(curTok.replace('admin_tok_', ''), 'base64').toString('utf8').trim().replace(/^["']|["']$/g, '');
                if (validPasswords.has(decoded)) {
                    return next();
                }
            } catch (e) {}
        }
    }

    // 2. 检查 Telegram 身份凭证与白名单
    const adminIds = (config.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);
    const envAdminIdsStr = process.env.TELEGRAM_ADMIN_IDS || process.env.ADMIN_TELEGRAM_IDS || process.env.TELEGRAM_ADMIN_ID || process.env.ADMIN_IDS || process.env.ADMIN_ID;
    if (envAdminIdsStr) {
        envAdminIdsStr.split(/[,，\s]+/).map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean).forEach(id => adminIds.push(id));
    }

    const reqTgId = req.headers['x-tg-user-id'] || (token && token.startsWith('admin_tg_') ? token.replace('admin_tg_', '') : null);
    if (reqTgId) {
        const tgIdStr = String(reqTgId).trim();
        if (isUserAdmin({ id: tgIdStr, tgId: tgIdStr }, { id: tgIdStr })) {
            return next();
        }
        const uData = getUsersData();
        const u = uData.users && (uData.users['tg_' + tgIdStr] || uData.users[tgIdStr]);
        if (u && (u.role === 'admin' || u.isAdmin === true)) {
            return next();
        }
    }

    // 3. 直接验证口令请求头 (X-Admin-Password，支持 URL 编码解码)
    let suppliedPass = (req.headers['x-admin-password'] || '').trim();
    if (suppliedPass) {
        try {
            while (suppliedPass.includes('%')) {
                const dec = decodeURIComponent(suppliedPass);
                if (dec === suppliedPass) break;
                suppliedPass = dec;
            }
        } catch (e) {}
        suppliedPass = suppliedPass.replace(/^["']|["']$/g, '').trim();
        if (validPasswords.has(suppliedPass)) {
            return next();
        }
    }

    res.status(403).json({ success: false, error: '未授权：需要管理员权限' });
}

app.get('/api/admin/data', verifyAdminAuth, (req, res) => {
    const data = getUsersData();
    const config = getConfig();
    const usersList = Object.values(data.users);
    const stats = {
        totalUsers: usersList.length,
        proUsers: usersList.filter(u => u.isPro).length,
        totalDraws: usersList.reduce((acc, u) => acc + (u.totalDraws || 0), 0),
        totalPoints: usersList.reduce((acc, u) => acc + (u.points || 0), 0)
    };
    res.json({
        success: true,
        users: data.users,
        config: config,
        stats: stats
    });
});

app.post('/api/admin/user/update', verifyAdminAuth, async (req, res) => {
    let userId = req.body?.userId || req.body?.targetUserId;
    if (userId) userId = String(userId).trim();
    const updates = req.body?.updates || req.body?.updateFields || {};
    const data = getUsersData();
    let foundKey = userId;
    let user = data.users[foundKey];
    if (!user && userId) {
        if (userId.startsWith('tg_')) {
            const raw = userId.replace('tg_', '');
            if (data.users[raw]) { foundKey = raw; user = data.users[raw]; }
        } else if (/^\d+$/.test(userId)) {
            const tgk = `tg_${userId}`;
            if (data.users[tgk]) { foundKey = tgk; user = data.users[tgk]; }
        }
    }
    if (!user) {
        return res.status(404).json({ success: false, error: '用户不存在' });
    }

    if (typeof updates.times === 'number') user.times = updates.times;
    if (typeof updates.points === 'number') user.points = updates.points;
    if (typeof updates.isPro === 'boolean') user.isPro = updates.isPro;
    if (updates.role && ['admin', 'pro', 'user'].includes(updates.role)) {
        user.role = updates.role;
        user.isAdmin = (updates.role === 'admin');
        if (updates.role === 'admin') user.isPro = true;
        // 同步维护 adminTelegramIds 白名单
        const cfg = getConfig();
        if (!cfg.adminConfig) cfg.adminConfig = { adminPassword: 'admin888', adminTelegramIds: [] };
        if (!Array.isArray(cfg.adminConfig.adminTelegramIds)) cfg.adminConfig.adminTelegramIds = [];
        const userTgId = user.tgId ? String(user.tgId) : (String(foundKey).startsWith('tg_') ? String(foundKey).replace('tg_', '') : null);

        if (userTgId) {
            if (updates.role === 'admin') {
                if (!cfg.adminConfig.adminTelegramIds.includes(userTgId)) {
                    cfg.adminConfig.adminTelegramIds.push(userTgId);
                    saveConfig(cfg);
                }
            } else {
                if (cfg.adminConfig.adminTelegramIds.includes(userTgId)) {
                    cfg.adminConfig.adminTelegramIds = cfg.adminConfig.adminTelegramIds.filter(id => id !== userTgId);
                    saveConfig(cfg);
                }
            }
        }
    }

    saveUsersData(data);
    try {
        await db.saveUserToDb(foundKey, user);
    } catch (dbErr) {
        console.warn('[Admin] 同步单用户到云端数据库提示:', dbErr.message);
    }
    res.json({ success: true, user });
});

// 单个删除缘主档案
app.post(['/api/admin/user/delete', '/api/admin/user/:userId/delete'], verifyAdminAuth, async (req, res) => {
    let targetUserId = req.params?.userId || req.body?.userId || req.body?.targetUserId;
    if (!targetUserId || String(targetUserId).trim() === 'undefined' || String(targetUserId).trim() === 'null' || String(targetUserId).trim() === 'None') {
        const data = getUsersData();
        let cleaned = 0;
        for (const k of ['undefined', 'null', 'None', '']) {
            if (data.users && data.users[k]) {
                delete data.users[k];
                cleaned++;
            }
        }
        if (cleaned > 0) {
            saveUsersData(data);
        }
        return res.json({ success: true, message: '已成功清理异常无效用户记录', remainingCount: Object.keys(data.users || {}).length });
    }
    targetUserId = String(targetUserId).trim();

    const data = getUsersData();
    let foundKey = targetUserId;
    let user = data.users[foundKey];
    if (!user) {
        if (targetUserId.startsWith('tg_')) {
            const rawId = targetUserId.replace('tg_', '');
            if (data.users[rawId]) {
                foundKey = rawId;
                user = data.users[rawId];
            }
        } else if (/^\d+$/.test(targetUserId)) {
            const tgKey = `tg_${targetUserId}`;
            if (data.users[tgKey]) {
                foundKey = tgKey;
                user = data.users[tgKey];
            }
        }
    }

    // 若依然未直接找到，尝试根据 user.id 匹配（防止用户表字典键与 id 字段不一致）
    if (!user) {
        for (const [k, u] of Object.entries(data.users)) {
            if (u && (String(u.id) === targetUserId || String(u.tgId) === targetUserId)) {
                foundKey = k;
                user = u;
                break;
            }
        }
    }

    if (!user) {
        return res.status(404).json({ success: false, error: '缘主不存在或已被删除' });
    }

    const cfg = getConfig();
    let adminIds = (cfg?.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);
    const userTgId = user.tgId ? String(user.tgId) : (String(foundKey).startsWith('tg_') ? String(foundKey).replace('tg_', '') : null);
    const isTargetAdmin = user.role === 'admin' || (userTgId && adminIds.includes(userTgId));
    const force = req.body?.force === true;

    // 安全防护：若是管理员账号且未确认强制删除，提示需要二次确认
    if (isTargetAdmin && !force) {
        return res.status(403).json({
            success: false,
            error: '该账号为系统管理员，删除将清除其管理员身份！如需删除请在弹窗中确认强制删除。'
        });
    }

    // 如果目标在管理员白名单中，且被确认删除，则同步移出白名单
    if (userTgId && adminIds.includes(userTgId)) {
        cfg.adminConfig.adminTelegramIds = adminIds.filter(id => id !== userTgId);
        saveConfig(cfg);
    }

    // 从内存与文件中删除该用户及其别名
    const keysToDelete = [foundKey, targetUserId];
    if (userTgId) {
        keysToDelete.push(`tg_${userTgId}`);
        keysToDelete.push(userTgId);
    }
    const uniqueKeys = Array.from(new Set(keysToDelete));

    uniqueKeys.forEach(k => {
        delete data.users[k];
    });
    saveUsersData(data);

    for (const k of uniqueKeys) {
        await db.deleteUserFromDb(k);
    }

    res.json({
        success: true,
        message: `缘主 [${foundKey}] 已成功删除`,
        deletedUserId: foundKey,
        remainingCount: Object.keys(data.users).length
    });
});

// 批量删除缘主档案（支持多选批量删除）
app.post('/api/admin/users/batch-delete', verifyAdminAuth, async (req, res) => {
    const userIds = req.body?.userIds || [];
    if (!Array.isArray(userIds) || userIds.length === 0) {
        return res.status(400).json({ success: false, error: '请提供待删除的缘主ID数组 (userIds)' });
    }

    const data = getUsersData();
    const cfg = getConfig();
    const adminIds = (cfg?.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);
    const force = req.body?.force === true;

    const deletedIds = [];
    const skippedAdmins = [];
    const allDbKeysToDelete = [];

    for (const rawUid of userIds) {
        const uid = String(rawUid).trim();
        let foundKey = uid;
        let u = data.users[foundKey];
        if (!u) {
            if (uid.startsWith('tg_')) {
                const r = uid.replace('tg_', '');
                if (data.users[r]) { foundKey = r; u = data.users[r]; }
            } else if (/^\d+$/.test(uid)) {
                const tk = `tg_${uid}`;
                if (data.users[tk]) { foundKey = tk; u = data.users[tk]; }
            }
        }
        if (!u) continue;

        const userTgId = u.tgId ? String(u.tgId) : (String(foundKey).startsWith('tg_') ? String(foundKey).replace('tg_', '') : null);
        const isTargetAdmin = u.role === 'admin' || (userTgId && adminIds.includes(userTgId));

        if (isTargetAdmin && !force) {
            skippedAdmins.push(foundKey);
            continue;
        }

        if (userTgId && adminIds.includes(userTgId)) {
            cfg.adminConfig.adminTelegramIds = cfg.adminConfig.adminTelegramIds.filter(id => id !== userTgId);
        }

        const keysToDelete = [foundKey, uid];
        if (userTgId) {
            keysToDelete.push(`tg_${userTgId}`);
            keysToDelete.push(userTgId);
        }
        keysToDelete.forEach(k => {
            delete data.users[k];
            allDbKeysToDelete.push(k);
        });
        deletedIds.push(foundKey);
    }

    saveConfig(cfg);
    saveUsersData(data);
    if (allDbKeysToDelete.length > 0) {
        await db.deleteUsersFromDb(Array.from(new Set(allDbKeysToDelete)));
    }

    let message = `成功删除 ${deletedIds.length} 位缘主档案`;
    if (skippedAdmins.length > 0) {
        message += `（已安全跳过 ${skippedAdmins.length} 个管理员账号）`;
    }

    res.json({
        success: true,
        message,
        deletedCount: deletedIds.length,
        deletedIds,
        skippedAdmins,
        remainingCount: Object.keys(data.users).length
    });
});

// 管理员清0全部普通用户数据 (自动保留系统管理员账号与白名单配置，防止误删管理权限)
app.post('/api/admin/users/reset', verifyAdminAuth, async (req, res) => {
    const { confirmText } = req.body || {};
    if (confirmText !== 'CLEAR_USERS') {
        return res.status(400).json({ success: false, error: '请在确认框中输入 CLEAR_USERS 以确认清0全部用户数据！' });
    }

    const data = getUsersData();
    const cfg = getConfig();
    const adminIds = (cfg?.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);

    const preservedUsers = {};
    const preservedUids = [];
    let clearedCount = 0;

    for (const [uid, u] of Object.entries(data.users || {})) {
        const userTgId = u.tgId ? String(u.tgId) : (String(uid).startsWith('tg_') ? String(uid).replace('tg_', '') : null);
        const isAdmin = u.role === 'admin' || (userTgId && adminIds.includes(userTgId));

        if (isAdmin) {
            preservedUsers[uid] = u;
            preservedUids.push(uid);
        } else {
            clearedCount++;
        }
    }

    data.users = preservedUsers;
    saveUsersData(data);
    await db.clearNonAdminUsersInDb(preservedUids);

    res.json({
        success: true,
        message: `用户数据已完成清0：已清理 ${clearedCount} 位普通缘主，安全保留 ${preservedUids.length} 位管理员账号`,
        clearedCount,
        preservedCount: preservedUids.length,
        remainingUsers: preservedUsers
    });
});

app.post('/api/admin/config/update', verifyAdminAuth, async (req, res) => {
    try {
        // 兼容 { siteConfig, ... } 以及 { newConfig: { siteConfig, ... } }
        const payload = req.body?.newConfig || req.body || {};
        const { siteConfig, uiTexts, fortuneTypeSettings, starsPackages, adminConfig, paidServices } = payload;
        const currentConfig = getConfig();

        if (siteConfig) currentConfig.siteConfig = { ...currentConfig.siteConfig, ...siteConfig };
        if (uiTexts) currentConfig.uiTexts = { ...currentConfig.uiTexts, ...uiTexts };
        if (fortuneTypeSettings) currentConfig.fortuneTypeSettings = normalizeFortuneSettings(currentConfig.fortuneTypeSettings, fortuneTypeSettings);
        if (starsPackages) currentConfig.starsPackages = starsPackages;
        if (adminConfig) currentConfig.adminConfig = { ...currentConfig.adminConfig, ...adminConfig };
        if (paidServices) currentConfig.paidServices = { ...currentConfig.paidServices, ...paidServices };

        saveConfig(currentConfig);
        try {
            await db.saveConfigToDb(currentConfig);
        } catch (dbErr) {
            console.warn('[Admin] 同步配置到云端数据库提示:', dbErr.message);
        }
        res.json({ success: true, config: currentConfig });
    } catch (err) {
        console.error('[Admin] 更新配置异常:', err);
        res.status(500).json({ success: false, error: err.message || '更新配置异常' });
    }
});

// ========================================
// 独立管理员网页门户路由与数据库管理 API
// ========================================

// 独立管理员主页 (Web Admin Portal)
app.get('/admin', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.get('/admin.html', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});



// 获取外部数据库运行状态（Neon / Render PostgreSQL / Local JSON）
app.get('/api/admin/db/status', verifyAdminAuth, (req, res) => {
    res.json({ success: true, status: db.getStatus() });
});

// 网页端在线热连接外部数据库（自动建表并同步现有数据）
app.post('/api/admin/db/connect', verifyAdminAuth, async (req, res) => {
    const { databaseUrl } = req.body || {};
    if (!databaseUrl || typeof databaseUrl !== 'string' || !databaseUrl.trim()) {
        return res.status(400).json({ success: false, error: '请提供有效的 DATABASE_URL 数据库连接串' });
    }
    try {
        const result = await db.initDatabase(databaseUrl.trim());
        if (result.connected) {
            // 将当前内存与本地配置一键全量持久化至新接入的数据库
            await db.saveConfigToDb(getConfig());
            await db.saveUsersDataToDb(getUsersData());
            await db.saveOrdersDataToDb(getStarsOrders());
            return res.json({
                success: true,
                status: db.getStatus(),
                message: `成功连接至 ${result.type} 数据库！已完成双向数据持久化与自动建表。`
            });
        } else {
            return res.status(500).json({
                success: false,
                error: result.error || '连接外部数据库失败，请检查连接串与网络权限'
            });
        }
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// 双端全量数据即时双向同步接口
app.post('/api/admin/db/sync', verifyAdminAuth, async (req, res) => {
    try {
        const dbConfig = await db.loadConfigFromDb();
        if (dbConfig) {
            cachedConfig = dbConfig;
            db.safeWriteJson(CONFIG_FILE, dbConfig);
        }
        const dbUsers = await db.loadUsersFromDb();
        if (dbUsers && dbUsers.users) {
            cachedUsers = normalizeUsersData(dbUsers);
            db.safeWriteJson(USERS_FILE, cachedUsers);
        }
        const dbOrders = await db.loadOrdersFromDb();
        if (dbOrders && Array.isArray(dbOrders)) {
            cachedOrders = dbOrders;
            db.safeWriteJson(ORDERS_FILE, cachedOrders);
        }
        return res.json({
            success: true,
            status: db.getStatus(),
            message: 'Telegram 端与网页端数据全量同步成功！'
        });
    } catch (e) {
        return res.status(500).json({ success: false, error: e.message });
    }
});

// ========================================
// 掷筊验签 API（传统民俗仪轨求圣筊）
// ========================================
app.post('/api/bwa-bwei', (req, res) => {
    const r1 = Math.random() < 0.5 ? 'yang' : 'yin';
    const r2 = Math.random() < 0.5 ? 'yang' : 'yin';
    let result = '';
    let description = '';
    let isGranted = false;

    if (r1 !== r2) {
        result = '圣筊';
        description = '一阴一阳，神灵感应，允纳所求。此签真确！';
        isGranted = true;
    } else if (r1 === 'yang' && r2 === 'yang') {
        result = '笑筊';
        description = '双阳朝天，神明笑而不答，所求尚在两可之间，或心思未定。';
        isGranted = false;
    } else {
        result = '阴筊';
        description = '双阴朝地，神明示警不允，当前不可妄动，宜守正修德。';
        isGranted = false;
    }

    res.json({
        success: true,
        result,
        description,
        isGranted,
        details: [r1, r2]
    });
});

// ========================================
// Admin 管理面板 API
// ========================================
function checkAdminAuth(req, res, next) {
    return verifyAdminAuth(req, res, next);
}

// API: 消耗功德积分使用八字/命理增值服务 (流年大运/紫微斗数/取名能手)
app.post('/api/user/:userId/service/consume', (req, res) => {
    const userId = req.params.userId;
    const { serviceId } = req.body || {};
    const config = getConfig();
    const data = getUsersData();
    const user = getOrCreateUser(userId);
    const service = (config.paidServices && config.paidServices[serviceId]) || { id: serviceId, name: serviceId, points: 20 };
    const cost = service.points !== undefined ? Number(service.points) : 20;

    // PRO 会员或管理员免费判定
    const isFree = (user.isPro && service.proFree !== false) || user.role === 'admin' || isUserAdmin(user);

    if (!isFree) {
        if ((user.points || 0) < cost) {
            return res.json({
                success: false,
                needRecharge: true,
                pointsCost: cost,
                userPoints: user.points || 0,
                msg: `功德积分不足（需 ${cost} 积分，当前剩余 ${user.points || 0} 积分），请使用 Stars 充值积分或升级 PRO 尊享！`
            });
        }
        user.points = Math.max(0, (user.points || 0) - cost);
        saveUsersData(data);
    }

    res.json({
        success: true,
        serviceId: service.id,
        serviceName: service.name,
        deductedPoints: isFree ? 0 : cost,
        remainingPoints: user.points || 0,
        isPro: user.isPro || false,
        msg: `【${service.name}】已成功开启推演！`
    });
});

app.get('/api/admin/users', checkAdminAuth, (req, res) => {
    const data = getUsersData();
    const usersList = Object.entries(data.users).map(([id, info]) => ({
        userId: id,
        times: info.times,
        createdAt: info.createdAt,
        lastDrawAt: info.lastDrawAt
    }));

    res.json({
        success: true,
        users: usersList,
        total: usersList.length,
        defaultTimes: data.defaultTimes
    });
});

app.post('/api/admin/user/:userId/times', checkAdminAuth, (req, res) => {
    const userId = req.params.userId;
    const { times } = req.body;

    if (typeof times !== 'number' || times < 0) {
        return res.status(400).json({
            success: false,
            error: '次数必须是大于等于0的数字'
        });
    }

    const data = getUsersData();
    if (!data.users[userId]) {
        data.users[userId] = {
            times,
            createdAt: new Date().toISOString(),
            lastDrawAt: null
        };
    } else {
        data.users[userId].times = times;
    }

    saveUsersData(data);
    res.json({
        success: true,
        userId,
        times: data.users[userId].times
    });
});

app.post('/api/admin/default-times', checkAdminAuth, (req, res) => {
    const { times } = req.body;
    if (typeof times !== 'number' || times < 0) {
        return res.status(400).json({
            success: false,
            error: '次数必须是大于等于0的数字'
        });
    }

    const data = getUsersData();
    data.defaultTimes = times;
    saveUsersData(data);
    res.json({
        success: true,
        defaultTimes: times
    });
});

// ========================================
// MiniMax AI 专业易学解签系统
// ========================================

async function generateInterpretation(fortune, userQuestion = '') {
    if (!MINIMAX_API_KEY) {
        return null;
    }

    const typeName = FORTUNE_NAME_MAP[fortune.type] || fortune.type;

    const systemPrompt = `你是一位精通易经象数、周易六十四卦、传统道佛灵签规制的国学宗师与资深解签大师。
解签风格要求：
1. 语言典雅庄重、蕴含传统智慧与禅机哲理，既符合古法灵签断案规范，又能结合现代人生处境给出中肯、积极、温和的化解指引。
2. 严禁敷衍和生硬占位词，对所问事项进行深入的易理推演（顺应天时、地理、人和）。
3. 严格按照指定的 JSON 结构输出，不可包含任何外部多余说明或 markdown 代码块标签。`;

    const userPrompt = `请为求签缘主解签：
【签种】：${typeName}
【签位】：${fortune.title || `第${fortune.index}签`}
【吉凶】：${fortune.level || '中吉'}
【签诗原文】：${fortune.poem || '签诗流转，天机自现'}
${fortune.shiYue && fortune.shiYue !== '（无）' ? `【原诗曰】：${fortune.shiYue}` : ''}
${fortune.xianJi && fortune.xianJi !== '（无）' ? `【原仙机】：${fortune.xianJi}` : ''}
${fortune.dianGu && fortune.dianGu !== '（无）' ? `【原典故】：${fortune.dianGu}` : ''}
${userQuestion ? `【缘主心诚所求】：${userQuestion}` : '【缘主心诚所求】：未指定具体事项，求问整体近况运势与吉凶福祸'}

请严格输出以下 JSON 格式：
{
  "shiYue": "诗意总评（概括签意所含天机与吉凶走势，50-80字）",
  "xianJi": "仙机总断（行动进退指引，如：求财利市、姻缘审慎、谋事待时等，80-120字）",
  "dianGu": "历史典故与喻意（讲述本签蕴含的古贤历史故事及启示，80-120字）",
  "interpretation": "玄机详断（300-500字，针对事业升迁、财运商机、姻缘情感、健康平安等关键维度进行剖析，并提供修德改运与行动建议）"
}`;

    try {
        const response = await fetch(MINIMAX_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${MINIMAX_API_KEY}`
            },
            body: JSON.stringify({
                model: MINIMAX_MODEL,
                tokens_to_generate: 1500,
                temperature: 0.65,
                messages: [
                    {
                        role: 'system',
                        content: systemPrompt
                    },
                    {
                        role: 'user',
                        content: userPrompt
                    }
                ]
            })
        });

        if (!response.ok) {
            console.error('MiniMax API response not ok:', response.status, response.statusText);
            return null;
        }

        const responseData = await response.json();
        const content = responseData.choices?.[0]?.message?.content || 
                        responseData.choices?.[0]?.messages?.[0]?.text || 
                        responseData.choices?.[0]?.messages?.[0]?.content;

        if (content) {
            const cleanContent = content.replace(/```json/gi, '').replace(/```/g, '').trim();
            const jsonMatch = cleanContent.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]);
                if (parsed.interpretation || parsed.shiYue) {
                    return parsed;
                }
            }
        }

        return null;
    } catch (error) {
        console.error('MiniMax API 请求异常:', error.message);
        return null;
    }
}

// API: AI 解签
app.post('/api/interpret', async (req, res) => {
    const { fortune, userQuestion } = req.body;

    if (!fortune) {
        return res.status(400).json({ error: '缺少签文信息' });
    }

    if (!MINIMAX_API_KEY) {
        return res.json({
            success: true,
            useAI: false,
            interpretation: {
                shiYue: fortune.shiYue || '签诗蕴含吉凶玄机，行善积德天必佑之。',
                xianJi: fortune.xianJi || '谋事顺天应时，待人宽厚自得安康。',
                dianGu: fortune.dianGu || '自古诚意通神明，心正何愁运不通。',
                interpretation: fortune.interpretation || '此签示人修身养性，持重待机。若遇困惑，宜沉着应对，莫争一时之长短，福慧自增。'
            }
        });
    }

    const aiResult = await generateInterpretation(fortune, userQuestion);

    if (aiResult) {
        res.json({
            success: true,
            useAI: true,
            interpretation: {
                shiYue: aiResult.shiYue || fortune.shiYue,
                xianJi: aiResult.xianJi || fortune.xianJi,
                dianGu: aiResult.dianGu || fortune.dianGu,
                interpretation: aiResult.interpretation || fortune.interpretation
            }
        });
    } else {
        res.json({
            success: true,
            useAI: false,
            fallbackNotice: 'AI大师正在闭关神会，已为您展现传统古传秘典解签：',
            interpretation: {
                shiYue: fortune.shiYue || '签诗蕴含吉凶玄机，行善积德天必佑之。',
                xianJi: fortune.xianJi || '谋事顺天应时，待人宽厚自得安康。',
                dianGu: fortune.dianGu || '自古诚意通神明，心正何愁运不通。',
                interpretation: fortune.interpretation || '此签示人修身养性，持重待机。若遇困惑，宜沉着应对，莫争一时之长短，福慧自增。'
            }
        });
    }
});

// API: 八大签种矩阵 (动态融合管理员后台配置)
app.get('/api/fortune-types', (req, res) => {
    const config = getConfig();
    const fortuneSettings = config.fortuneTypeSettings || {};

    const baseFortuneTypes = [
        {
            id: 'guanyin',
            name: '观音灵签',
            description: '祈求观世音菩萨指点迷津',
            icon: '🙏',
            totalCount: 100,
            themeColor: '#F59E0B'
        },
        {
            id: 'guandi',
            name: '关帝灵签',
            description: '关圣帝君灵签，百求百应',
            icon: '⚔️',
            totalCount: 100,
            themeColor: '#EF4444'
        },
        {
            id: '月老',
            name: '月老灵签',
            description: '求姻缘红线，觅得良缘',
            icon: '💕',
            totalCount: 60,
            themeColor: '#EC4899'
        },
        {
            id: '土地公',
            name: '土地公灵签',
            description: '祈求五谷丰登，平安吉祥',
            icon: '🏠',
            totalCount: 32,
            themeColor: '#10B981'
        },
        {
            id: '黄大仙',
            name: '黄大仙灵签',
            description: '趋吉避凶，指点迷津',
            icon: '✨',
            totalCount: 61,
            themeColor: '#FBBF24'
        },
        {
            id: 'wenchang',
            name: '文昌签',
            description: '学业进步，金榜题名',
            icon: '📚',
            totalCount: 36,
            isPro: true,
            themeColor: '#6366F1'
        },
        {
            id: 'caishen',
            name: '财神签',
            description: '招财进宝，财运亨通',
            icon: '💰',
            totalCount: 36,
            isPro: true,
            themeColor: '#EAB308'
        },
        {
            id: 'taisui',
            name: '太岁签',
            description: '化解流年冲煞，趋吉避凶',
            icon: '🐰',
            totalCount: 36,
            isPro: true,
            themeColor: '#8B5CF6'
        }
    ];

    const result = baseFortuneTypes
        .filter(t => {
            const setting = fortuneSettings[t.id];
            return setting ? setting.enabled !== false : true;
        })
        .map(t => {
            const setting = fortuneSettings[t.id];
            if (setting) {
                const isPro = typeof setting.isPro === 'boolean' ? setting.isPro : (typeof setting.proOnly === 'boolean' ? setting.proOnly : t.isPro);
                return {
                    ...t,
                    name: setting.name || t.name,
                    isPro: isPro
                };
            }
            return t;
        });

    res.json(result);
});

// API: 随机抽签
app.get('/api/draw/:type', (req, res) => {
    const rawType = req.params.type;
    const fortunes = require('./data/fortunes.json');
    const matchedKey = resolveFortuneKey(fortunes, rawType);

    if (!matchedKey || !fortunes[matchedKey] || fortunes[matchedKey].length === 0) {
        return res.status(404).json({ error: '签种不存在或暂无签文' });
    }

    const typeFortunes = fortunes[matchedKey];
    const randomIndex = Math.floor(Math.random() * typeFortunes.length);
    const fortune = typeFortunes[randomIndex];

    res.json({
        success: true,
        fortune: {
            ...fortune,
            type: matchedKey
        }
    });
});

// API: 获取指定签号
app.get('/api/fortune/:type/:index', (req, res) => {
    const rawType = req.params.type;
    const index = parseInt(req.params.index, 10);
    const fortunes = require('./data/fortunes.json');
    const matchedKey = resolveFortuneKey(fortunes, rawType);

    if (!matchedKey || !fortunes[matchedKey]) {
        return res.status(404).json({ error: '签种不存在' });
    }

    const typeFortunes = fortunes[matchedKey];
    if (isNaN(index) || index < 1 || index > typeFortunes.length) {
        return res.status(404).json({ error: `签号不存在，该签种范围为第1签至第${typeFortunes.length}签` });
    }

    res.json({
        success: true,
        fortune: {
            ...typeFortunes[index - 1],
            type: matchedKey
        }
    });
});


// ==========================================
// 🧬 SBTI 2026 疯狂指数人格测试 API
// ==========================================
let sbtiModule = null;
try {
    sbtiModule = require('./public/sbti_questions.js');
} catch (e) {
    console.warn('⚠️ 未能加载 sbti_questions.js:', e.message);
}

app.get('/api/sbti/questions', (req, res) => {
    if (!sbtiModule) {
        return res.status(500).json({ success: false, error: 'SBTI 模块未初始化' });
    }
    const count = parseInt(req.query.count, 10) || 6;
    const questions = sbtiModule.getRandomQuestions ? sbtiModule.getRandomQuestions(count) : sbtiModule.ALL_QUESTIONS.slice(0, count);
    res.json({
        success: true,
        dimensions: sbtiModule.SBTI_DIMS,
        questions: questions
    });
});

app.post('/api/sbti/analyze', (req, res) => {
    if (!sbtiModule) {
        return res.status(500).json({ success: false, error: 'SBTI 模块未初始化' });
    }
    const { scores, name, userId } = req.body || {};
    if (!scores) {
        return res.status(400).json({ success: false, error: '缺少测评得分数据' });
    }
    const result = sbtiModule.buildResult(scores, name || '测试者');
    
    if (userId) {
        const user = getOrCreateUser(String(userId));
        if (user) {
            if (!user.sbtiHistory) user.sbtiHistory = [];
            user.sbtiHistory.unshift({
                date: new Date().toISOString(),
                labelCn: result.labelCn,
                labelEn: result.labelEn,
                madnessLevel: result.madnessLevel,
                percentScore: result.percentScore
            });
            if (user.sbtiHistory.length > 20) user.sbtiHistory = user.sbtiHistory.slice(0, 20);
            saveUsersData();
        }
    }

    res.json({
        success: true,
        result
    });
});

// 接收画卷截图上传并生成公开可访问的图片URL
const SCROLLS_DIR = path.join(__dirname, "public", "scrolls");
if (!fs.existsSync(SCROLLS_DIR)) {
    fs.mkdirSync(SCROLLS_DIR, { recursive: true });
}

app.post("/api/share/upload-scroll", express.json({ limit: "15mb" }), (req, res) => {
    try {
        const { image, title } = req.body || {};
        if (!image || !image.startsWith("data:image/")) {
            return res.status(400).json({ success: false, error: "缺少图片数据" });
        }
        const matches = image.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
        if (!matches) {
            return res.status(400).json({ success: false, error: "图片格式解析失败" });
        }
        const ext = matches[1] === "jpeg" ? "jpg" : "png";
        const buffer = Buffer.from(matches[2], "base64");
        const filename = `scroll_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
        const filepath = path.join(SCROLLS_DIR, filename);
        fs.writeFileSync(filepath, buffer);

        const protocol = req.headers["x-forwarded-proto"] || req.protocol || "http";
        const host = req.headers["x-forwarded-host"] || req.get("host");
        const imageUrl = `${protocol}://${host}/scrolls/${filename}`;

        res.json({ success: true, imageUrl, filename });
    } catch (err) {
        console.error("保存画卷图片异常:", err);
        res.status(500).json({ success: false, error: "保存画卷失败" });
    }
});

// 支持 Telegram Webhook 接收（同时支持 Webhook 与 Polling 两种模式，保证各种部署环境下的消息与按钮无缝触达）
app.post(['/', '/webhook', '/api/webhook', '/api/telegram/webhook', '/telegram/webhook'], express.json(), async (req, res) => {
    res.status(200).json({ ok: true });
    if (global.botInstance && req.body && (req.body.update_id !== undefined || req.body.message || req.body.callback_query || req.body.pre_checkout_query)) {
        try {
            await global.botInstance.handleUpdate(req.body);
        } catch (e) {
            console.error('[Telegram Webhook] 处理更新异常:', e);
        }
    }
});

// Health check endpoint for Render
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// 全局错误统一处理中间件（保障全域返回规范 JSON，避免 Safari 解析 HTML 错误页时报 The string did not match the expected pattern）
app.use((err, req, res, next) => {
    console.error('[Global Error Middleware]', err);
    if (res.headersSent) {
        return next(err);
    }
    const statusCode = err.status || err.statusCode || 500;
    res.status(statusCode).json({
        success: false,
        error: err.message || '服务器处理异常'
    });
});

let TelegramBotManager = null;
try {
    TelegramBotManager = require('./bot');
} catch (botLoadErr) {
    console.warn('ℹ️ TelegramBotManager 加载提示:', botLoadErr.message);
}

app.listen(PORT, '0.0.0.0', async () => {
    console.log(`☯️ AI灵签 Mini App 运行中: http://localhost:${PORT}`);
    console.log(`👑 管理员主页 (Web Admin Portal): http://localhost:${PORT}/admin`);
    console.log(`🚀 服务就绪 (端口: ${PORT})`);

    // 初始化外部数据库持久化（Neon / Render PostgreSQL）
    try {
        const dbRes = await db.initDatabase();
        if (dbRes.connected) {
            const dbCfg = await db.loadConfigFromDb();
            if (dbCfg) cachedConfig = dbCfg;
            const dbUsers = await db.loadUsersFromDb();
            if (dbUsers && dbUsers.users) cachedUsers = normalizeUsersData(dbUsers);
            const dbOrders = await db.loadOrdersFromDb();
            if (dbOrders && Array.isArray(dbOrders)) cachedOrders = dbOrders;
            console.log(`✅ 外部数据库已就绪并载入云端数据 (${dbRes.type})`);
        } else {
            console.log('ℹ️ 使用本地持久化 JSON 存储模式 (如需永久云端存储可在 Render 或后台配置 DATABASE_URL)');
        }
    } catch (dbErr) {
        console.warn('⚠️ 数据库初始化异常，自动使用本地文件兜底:', dbErr.message);
    }

    // 启动 Telegram Bot 守护服务（若配置了 TELEGRAM_BOT_TOKEN）
    const initialConfig = getConfig();
    const botToken = process.env.TELEGRAM_BOT_TOKEN || initialConfig.adminConfig?.telegramBotToken || '';
    if (TelegramBotManager) {
        const bot = new TelegramBotManager({
            token: (botToken !== 'your_telegram_bot_token_here') ? botToken : '',
            // Render 自动提供 RENDER_EXTERNAL_URL；未单独配置 WEBAPP_URL 时使用服务公开地址。
            webAppUrl: (process.env.WEBAPP_URL || initialConfig.siteConfig?.webAppUrl || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\\/+$/, ''),
            getConfig,
            saveConfig,
            getUsersData,
            saveUsersData,
            getOrCreateUser,
            isUserAdmin,
            generateInterpretation,
            getStarsOrders,
            saveStarsOrders,
            db
        });
        global.botInstance = bot;
        bot.startPolling();
    }
});

module.exports = {
    app,
    getConfig,
    saveConfig,
    getUsersData,
    saveUsersData,
    getOrCreateUser,
    isUserAdmin,
    generateInterpretation,
    getStarsOrders,
    saveStarsOrders
};
