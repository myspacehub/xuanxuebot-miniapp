/**
 * ☯️ 东方玄学 数据库持久化层 (Database Persistence Layer)
 * 支持 Render PostgreSQL、Neon、Supabase 等外部数据库，并无缝向下兼容本地 JSON 文件存储。
 * 具备自动建表、初次数据迁移、断网平滑降级与双端实时同步机制。
 */

const fs = require('fs');
const path = require('path');

let pg = null;
try {
    pg = require('pg');
} catch (e) {
    console.warn('[DB] 未检测到 pg 模块，将纯采用本地持久化文件模式运行');
}

const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const ORDERS_FILE = path.join(DATA_DIR, 'stars_orders.json');

// 确保存储目录存在
if (!fs.existsSync(DATA_DIR)) {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
    } catch (e) {}
}

let pool = null;
let dbConnected = false;
let dbType = 'local_json'; // 'neon' | 'render_postgres' | 'postgres' | 'local_json'
let lastDbError = null;
let currentDbUrl = null;

// 本地文件原子写入
function safeWriteJson(filePath, data) {
    try {
        const tmp = `${filePath}.tmp.${Date.now()}`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(tmp, filePath);
        return true;
    } catch (e) {
        console.error(`[DB] 写入文件失败 ${filePath}:`, e.message);
        return false;
    }
}

function safeReadJson(filePath, fallback = {}) {
    try {
        if (fs.existsSync(filePath)) {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
    } catch (e) {
        console.error(`[DB] 读取文件失败 ${filePath}:`, e.message);
    }
    return fallback;
}

/**
 * 初始化数据库连接与表结构
 */
async function initDatabase(customUrl = null) {
    let rawUrl = (customUrl || process.env.DATABASE_URL || '').trim();
    // 移除可能误带的外层单双引号或换行符
    rawUrl = rawUrl.replace(/^["']|["']$/g, '').trim();

    if (!rawUrl || !pg) {
        dbConnected = false;
        dbType = 'local_json';
        currentDbUrl = null;
        console.log('[DB] 未检测到有效 DATABASE_URL，当前使用本地文件持久化模式 (data/*.json)');
        return { connected: false, type: 'local_json' };
    }

    const connUrl = rawUrl;

    try {
        if (connUrl.includes('neon.tech')) {
            dbType = 'neon';
        } else if (connUrl.includes('render.com') || connUrl.includes('oregon-postgres') || connUrl.includes('frankfurt-postgres')) {
            dbType = 'render_postgres';
        } else {
            dbType = 'postgres';
        }

        // 关闭旧连接池
        if (pool) {
            try {
                await pool.end();
            } catch (e) {}
        }

        // 创建连接池，支持 SSL 自签名与连接复用
        pool = new pg.Pool({
            connectionString: connUrl,
            ssl: {
                rejectUnauthorized: false
            },
            max: 10,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 10000
        });

        // 监听 Pool 全局异常，防止 Neon Serverless 睡眠唤醒导致的未捕获错误
        pool.on('error', (err) => {
            console.warn('[DB Pool] 空闲连接池后台捕获异常 (已安全维护):', err.message);
        });

        // 验证连接
        const client = await pool.connect();
        try {
            // 自动建表（具备表结构安全幂等性）
            await client.query(`
                CREATE TABLE IF NOT EXISTS app_config (
                    key VARCHAR(64) PRIMARY KEY,
                    data JSONB NOT NULL,
                    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                );
                CREATE TABLE IF NOT EXISTS app_users (
                    id VARCHAR(128) PRIMARY KEY,
                    data JSONB NOT NULL,
                    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                );
                CREATE TABLE IF NOT EXISTS app_orders (
                    order_id VARCHAR(128) PRIMARY KEY,
                    data JSONB NOT NULL,
                    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                );
            `);

            // 如果是全新数据库，将本地初始数据自动迁移至数据库
            const cfgCheck = await client.query(`SELECT key FROM app_config WHERE key = 'site_config' LIMIT 1`);
            if (cfgCheck.rows.length === 0 && fs.existsSync(CONFIG_FILE)) {
                const localCfg = safeReadJson(CONFIG_FILE, null);
                if (localCfg) {
                    await client.query(
                        `INSERT INTO app_config (key, data, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (key) DO UPDATE SET data = $2, updated_at = NOW()`,
                        ['site_config', localCfg]
                    );
                    console.log('[DB] 初始配置已成功同步迁移至外部数据库');
                }
            } else {
                // 品牌名自动无损迁移：将数据库中所有「东方玄学」/「AI好签」/「AI灵签」统一平滑规范为「东方灵签」
                try {
                    await client.query(`
                        UPDATE app_config 
                        SET data = regexp_replace(regexp_replace(regexp_replace(data::text, '东方玄学', '东方灵签', 'g'), 'AI好签', '东方灵签', 'g'), 'AI灵签', '东方灵签', 'g')::jsonb, updated_at = NOW() 
                        WHERE key = 'site_config' AND (data::text LIKE '%东方玄学%' OR data::text LIKE '%AI好签%' OR data::text LIKE '%AI灵签%')
                    `);
                } catch (e) {
                    // ignore if migration not needed
                }
            }

            const usersCheck = await client.query(`SELECT id FROM app_users LIMIT 1`);
            if (usersCheck.rows.length === 0 && fs.existsSync(USERS_FILE)) {
                const localUsers = safeReadJson(USERS_FILE, { users: {} });
                const userEntries = Object.entries(localUsers.users || {});
                for (const [uid, udata] of userEntries) {
                    await client.query(
                        `INSERT INTO app_users (id, data, updated_at) VALUES ($1, $2, NOW()) ON CONFLICT (id) DO NOTHING`,
                        [uid, udata]
                    );
                }
                console.log(`[DB] 已迁移 ${userEntries.length} 位缘主初始档案至外部数据库`);
            }

            const ordersCheck = await client.query(`SELECT order_id FROM app_orders LIMIT 1`);
            if (ordersCheck.rows.length === 0 && fs.existsSync(ORDERS_FILE)) {
                const localOrders = safeReadJson(ORDERS_FILE, []);
                const orderList = Array.isArray(localOrders) ? localOrders : (localOrders.orders || []);
                for (const order of orderList) {
                    if (order && order.orderId) {
                        await client.query(
                            `INSERT INTO app_orders (order_id, data, created_at) VALUES ($1, $2, NOW()) ON CONFLICT (order_id) DO NOTHING`,
                            [order.orderId, order]
                        );
                    }
                }
                console.log(`[DB] 已迁移 ${orderList.length} 条初始订单流水至外部数据库`);
            }

            dbConnected = true;
            lastDbError = null;
            currentDbUrl = connUrl;
            process.env.DATABASE_URL = connUrl;
            console.log(`[DB] 数据库连接就绪 (${dbType})，已开启云端持久化存储与双端实时同步机制！`);
            return { connected: true, type: dbType };
        } finally {
            client.release();
        }
    } catch (err) {
        dbConnected = false;
        lastDbError = err.message;
        console.error('[DB] 连接外部数据库失败，已自动降级至本地持久化文件模式:', err.message);
        return { connected: false, type: 'local_json', error: err.message };
    }
}

/**
 * 读写配置
 */
async function loadConfigFromDb() {
    if (dbConnected && pool) {
        try {
            const res = await pool.query(`SELECT data FROM app_config WHERE key = 'site_config' LIMIT 1`);
            if (res.rows.length > 0 && res.rows[0].data) {
                let data = res.rows[0].data;
                if (JSON.stringify(data).includes('东方玄学') || JSON.stringify(data).includes('AI好签') || JSON.stringify(data).includes('AI灵签')) {
                    const fixedJson = JSON.stringify(data).replace(/东方玄学|AI好签|AI灵签/g, '东方灵签');
                    data = JSON.parse(fixedJson);
                    saveConfigToDb(data);
                }
                return data;
            }
        } catch (e) {
            console.warn('[DB] 从数据库读取配置失败，回退到本地缓存:', e.message);
        }
    }
    const local = safeReadJson(CONFIG_FILE, null);
    if (local && (JSON.stringify(local).includes('东方玄学') || JSON.stringify(local).includes('AI好签') || JSON.stringify(local).includes('AI灵签'))) {
        const fixed = JSON.parse(JSON.stringify(local).replace(/东方玄学|AI好签|AI灵签/g, '东方灵签'));
        safeWriteJson(CONFIG_FILE, fixed);
        return fixed;
    }
    return local;
}

async function saveConfigToDb(config) {
    // 1. 本地文件始终做一次持久化备份
    safeWriteJson(CONFIG_FILE, config);

    // 2. 如果数据库连接，写入数据库
    if (dbConnected && pool) {
        try {
            await pool.query(
                `INSERT INTO app_config (key, data, updated_at) VALUES ($1, $2, NOW()) 
                 ON CONFLICT (key) DO UPDATE SET data = $2, updated_at = NOW()`,
                ['site_config', config]
            );
            return true;
        } catch (e) {
            console.error('[DB] 配置保存到数据库失败:', e.message);
            return false;
        }
    }
    return true;
}

/**
 * 读写用户数据
 */
async function loadUsersFromDb() {
    if (dbConnected && pool) {
        try {
            // 先在数据库层清理所有无效、异常的占位用户记录
            try {
                await pool.query(`DELETE FROM app_users WHERE id IN ('undefined', 'null', 'None', '') OR id IS NULL`);
            } catch (pErr) {}

            const res = await pool.query(`SELECT id, data FROM app_users`);
            const users = {};
            const numericIdsToDelete = [];
            res.rows.forEach(r => {
                if (!r.id || r.id === 'undefined' || r.id === 'null' || r.id === 'None') return;
                users[r.id] = r.data;
                if (/^\d+$/.test(r.id)) {
                    numericIdsToDelete.push(r.id);
                }
            });
            if (numericIdsToDelete.length > 0) {
                try {
                    await pool.query(`DELETE FROM app_users WHERE id = ANY($1::text[])`, [numericIdsToDelete]);
                } catch (delErr) {
                    console.warn('[DB] 清理纯数字重复用户记录失败:', delErr.message);
                }
            }
            return { users };
        } catch (e) {
            console.warn('[DB] 从数据库读取用户列表失败，回退到本地缓存:', e.message);
        }
    }
    return safeReadJson(USERS_FILE, { users: {} });
}

async function saveUserToDb(userId, userData) {
    if (!userId || userId === 'undefined' || userId === 'null' || userId === 'None') return;
    if (dbConnected && pool) {
        try {
            await pool.query(
                `INSERT INTO app_users (id, data, updated_at) VALUES ($1, $2, NOW()) 
                 ON CONFLICT (id) DO UPDATE SET data = $2, updated_at = NOW()`,
                [userId, userData]
            );
        } catch (e) {
            console.error(`[DB] 保存用户 ${userId} 到数据库失败:`, e.message);
        }
    }
}

async function saveUsersDataToDb(data) {
    // 本地持久化
    safeWriteJson(USERS_FILE, data);

    if (dbConnected && pool && data && data.users) {
        try {
            for (const [uid, udata] of Object.entries(data.users)) {
                if (/^\d+$/.test(uid)) continue; // 跳过纯数字键名，防止在云端数据库产生重复记录
                await pool.query(
                    `INSERT INTO app_users (id, data, updated_at) VALUES ($1, $2, NOW()) 
                     ON CONFLICT (id) DO UPDATE SET data = $2, updated_at = NOW()`,
                    [uid, udata]
                );
            }
        } catch (e) {
            console.error('[DB] 批量保存用户数据失败:', e.message);
        }
    }
}

/**
 * 删除用户数据（单用户 & 批量）
 */
async function deleteUserFromDb(userId) {
    if (dbConnected && pool && userId) {
        try {
            await pool.query(`DELETE FROM app_users WHERE id = $1`, [String(userId)]);
            return true;
        } catch (e) {
            console.error(`[DB] 从数据库删除用户 ${userId} 失败:`, e.message);
            return false;
        }
    }
    return true;
}

async function deleteUsersFromDb(userIds) {
    if (dbConnected && pool && Array.isArray(userIds) && userIds.length > 0) {
        try {
            await pool.query(`DELETE FROM app_users WHERE id = ANY($1::text[])`, [userIds.map(String)]);
            return true;
        } catch (e) {
            console.error('[DB] 数据库批量删除用户失败:', e.message);
            return false;
        }
    }
    return true;
}

/**
 * 读写订单流水
 */
async function loadOrdersFromDb() {
    if (dbConnected && pool) {
        try {
            const res = await pool.query(`SELECT order_id, data FROM app_orders ORDER BY created_at DESC`);
            return res.rows.map(r => r.data);
        } catch (e) {
            console.warn('[DB] 从数据库读取订单失败，回退到本地缓存:', e.message);
        }
    }
    const local = safeReadJson(ORDERS_FILE, []);
    return Array.isArray(local) ? local : (local.orders || []);
}

async function saveOrderToDb(orderId, orderData) {
    if (dbConnected && pool) {
        try {
            await pool.query(
                `INSERT INTO app_orders (order_id, data, created_at) VALUES ($1, $2, NOW()) 
                 ON CONFLICT (order_id) DO UPDATE SET data = $2`,
                [orderId, orderData]
            );
        } catch (e) {
            console.error(`[DB] 保存订单 ${orderId} 到数据库失败:`, e.message);
        }
    }
}

async function saveOrdersDataToDb(orders) {
    const list = Array.isArray(orders) ? orders : (orders?.orders || []);
    safeWriteJson(ORDERS_FILE, list);
    if (dbConnected && pool && Array.isArray(list)) {
        try {
            for (const o of list) {
                if (o && o.orderId) {
                    await pool.query(
                        `INSERT INTO app_orders (order_id, data, created_at) VALUES ($1, $2, NOW()) 
                         ON CONFLICT (order_id) DO UPDATE SET data = $2`,
                        [o.orderId, o]
                    );
                }
            }
        } catch (e) {
            console.error('[DB] 批量保存订单失败:', e.message);
        }
    }
}

/**
 * 清空重置（清0）数据
 */
async function clearAllOrdersInDb() {
    safeWriteJson(ORDERS_FILE, []);
    if (dbConnected && pool) {
        try {
            await pool.query(`TRUNCATE TABLE app_orders`);
            return true;
        } catch (e) {
            console.error('[DB] 清空订单表失败:', e.message);
            return false;
        }
    }
    return true;
}

async function clearNonAdminUsersInDb(preserveUserIds = []) {
    if (dbConnected && pool) {
        try {
            if (Array.isArray(preserveUserIds) && preserveUserIds.length > 0) {
                await pool.query(`DELETE FROM app_users WHERE NOT (id = ANY($1::text[]))`, [preserveUserIds.map(String)]);
            } else {
                await pool.query(`TRUNCATE TABLE app_users`);
            }
            return true;
        } catch (e) {
            console.error('[DB] 清空用户表失败:', e.message);
            return false;
        }
    }
    return true;
}

/**
 * 获取当前数据库运行状态
 */
function getStatus() {
    const effectiveUrl = currentDbUrl || process.env.DATABASE_URL || '';
    return {
        connected: dbConnected,
        type: dbType,
        hasEnvDatabaseUrl: !!effectiveUrl,
        maskedUrl: effectiveUrl 
            ? effectiveUrl.replace(/:\/\/[^:]+:([^@]+)@/, '://***:***@')
            : null,
        lastError: lastDbError
    };
}

module.exports = {
    initDatabase,
    loadConfigFromDb,
    saveConfigToDb,
    loadUsersFromDb,
    saveUserToDb,
    saveUsersDataToDb,
    deleteUserFromDb,
    deleteUsersFromDb,
    loadOrdersFromDb,
    saveOrderToDb,
    saveOrdersDataToDb,
    clearAllOrdersInDb,
    clearNonAdminUsersInDb,
    getStatus,
    safeReadJson,
    safeWriteJson
};
