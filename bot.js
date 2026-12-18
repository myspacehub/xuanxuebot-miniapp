/**
 * 🤖 Telegram Bot 模块 (bot.js)
 * 全功能对齐 Mini App：
 * 1. 完整八大灵签 (观音, 关帝, 月老, 土地公, 黄大仙, 文昌, 财神, 太岁)
 * 2. PRO 会员及专属签种权限校验与功德积分抵扣
 * 3. 每日求签配额管理与扣减，与 Mini App 用户数据全量同步
 * 4. 传统古法掷筊仪式 (一阴一阳为圣筊、双阳为笑筊、双阴为阴筊)
 * 5. 易经大模型 AI 深度解签 (运势推演、仙机指点、古贤典故、玄机详断，支持指定问事维度)
 * 6. 个人功德档案 (/my, /profile)，查看剩余求签次数、功德积分、PRO状态与累计求签
 * 7. 每日祈福签到领功德 (/daily, /qiandao)
 * 8. Telegram Stars 原生发票充值 (/buy, /stars, /recharge)，支持会员升级与积分充值
 * 9. 管理员私聊快捷面板与一键指令 (/admin)
 * 10. 一键呼出 Telegram Mini App
 */

const https = require('https');
const path = require('path');
const fs = require('fs');

class TelegramBotManager {
    constructor(options = {}) {
        this.token = options.token || process.env.TELEGRAM_BOT_TOKEN || '';
        this.webAppUrl = options.webAppUrl || process.env.WEBAPP_URL || '';
        this.polling = false;
        this.lastUpdateId = 0;
        this.pollTimeout = null;

        // 外部注入的函数与存储引用
        this.getConfig = options.getConfig || null;
        this.saveConfig = options.saveConfig || null;
        this.getUsersData = options.getUsersData || null;
        this.saveUsersData = options.saveUsersData || null;
        this.getOrCreateUser = options.getOrCreateUser || null;
        this.isUserAdmin = options.isUserAdmin || null;
        this.generateInterpretation = options.generateInterpretation || null;
        this.getStarsOrders = options.getStarsOrders || null;
        this.saveStarsOrders = options.saveStarsOrders || null;
        this.db = options.db || null;

        // 会话等待用户输入提问的状态管理 (chatId -> { fortune, typeKey, stickIndex, timestamp })
        this.userPendingQuestions = new Map();

        // 会话等待输入管理员认证口令的状态管理 (chatId -> { userId, timestamp })
        this.pendingAdminAuth = new Map();

        // 预加载八大签种数据
        this.fortuneData = {};
        this.loadFortuneData();

        // 八大签种基础元数据
        this.CANONICAL_FORTUNES = [
            { id: 'guanyin', name: '观音灵签', icon: '🙏', desc: '指点迷津·普渡吉祥', defaultPro: false },
            { id: 'guandi', name: '关帝灵签', icon: '⚔️', desc: '忠义千秋·百求百应', defaultPro: false },
            { id: '月老', name: '月老灵签', icon: '💕', desc: '红线良缘·情定三生', defaultPro: false },
            { id: '土地公', name: '土地公灵', icon: '🏠', desc: '福德正神·阖家安泰', defaultPro: false },
            { id: '黄大仙', name: '黄大仙签', icon: '✨', desc: '有求必应·趋吉避凶', defaultPro: false },
            { id: 'wenchang', name: '文昌签', icon: '📚', desc: '金榜题名·学业高升', defaultPro: true },
            { id: 'caishen', name: '财神签', icon: '💰', desc: '五路迎祥·财源滚滚', defaultPro: true },
            { id: 'taisui', name: '太岁签', icon: '🐰', desc: '流年化煞·趋吉避凶', defaultPro: true }
        ];

        // 签种键与别名双向对照
        this.KEY_ALIASES = {
            'guanyin': 'guanyin', '观音': 'guanyin', '观音灵签': 'guanyin',
            'guandi': 'guandi', '关帝': 'guandi', '关公': 'guandi', '关帝灵签': 'guandi',
            'yuelao': '月老', '月老': '月老', '月老灵签': '月老',
            'tudigong': '土地公', '土地公': '土地公', '土地': '土地公', '土地公灵签': '土地公',
            'huangdaxian': '黄大仙', '黄大仙': '黄大仙', '黄大仙灵签': '黄大仙',
            'wenchang': 'wenchang', '文昌': 'wenchang', '文昌签': 'wenchang', '文昌帝君签': 'wenchang',
            'caishen': 'caishen', '财神': 'caishen', '财神签': 'caishen', '五路财神签': 'caishen',
            'taisui': 'taisui', '太岁': 'taisui', '太岁签': 'taisui', '本命太岁签': 'taisui'
        };
    }

    loadFortuneData() {
        try {
            const p = path.join(__dirname, 'data', 'fortunes.json');
            if (fs.existsSync(p)) {
                this.fortuneData = JSON.parse(fs.readFileSync(p, 'utf8'));
            }
        } catch (e) {
            console.error('[Telegram Bot] 载入灵签数据失败:', e.message);
        }
    }

    /**
     * 获取用户资料 (如果未注入则通过文件或兜底处理)
     */
    getUser(tgUser) {
        if (!tgUser || !tgUser.id) return null;
        const userId = `tg_${tgUser.id}`;
        if (typeof this.getOrCreateUser === 'function') {
            return this.getOrCreateUser(userId, tgUser);
        }
        return {
            id: userId,
            tgId: String(tgUser.id),
            nickname: tgUser.first_name || '',
            username: tgUser.username || '',
            role: 'user',
            isPro: false,
            times: 3,
            points: 50,
            totalDraws: 0
        };
    }

    /**
     * 保存用户资料
     */
    saveUser(user) {
        if (!user || !user.id) return;
        if (typeof this.getUsersData === 'function' && typeof this.saveUsersData === 'function') {
            const data = this.getUsersData();
            data.users[user.id] = user;
            this.saveUsersData(data);
        }
    }

    /**
     * 获取当前系统配置
     */
    getCurrentConfig() {
        if (typeof this.getConfig === 'function') {
            return this.getConfig();
        }
        try {
            const p = path.join(__dirname, 'data', 'config.json');
            if (fs.existsSync(p)) {
                return JSON.parse(fs.readFileSync(p, 'utf8'));
            }
        } catch (e) {}
        return { siteConfig: {}, fortuneTypeSettings: {}, starsPackages: [] };
    }

    /**
     * 判断签种是否为 PRO 专属
     */
    isTypePro(typeKey) {
        const config = this.getCurrentConfig();
        const settings = config.fortuneTypeSettings || {};
        const setting = settings[typeKey];
        if (setting) {
            return setting.isPro === true || setting.proOnly === true;
        }
        const item = this.CANONICAL_FORTUNES.find(f => f.id === typeKey);
        return item ? item.defaultPro : false;
    }

    /**
     * 发送 Telegram Bot API 请求
     */
    apiCall(method, params = {}) {
        return new Promise((resolve, reject) => {
            if (!this.token) {
                return reject(new Error('TELEGRAM_BOT_TOKEN 未配置'));
            }

            const postData = JSON.stringify(params);
            const options = {
                hostname: 'api.telegram.org',
                port: 443,
                path: `/bot${this.token}/${method}`,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(postData)
                },
                timeout: 35000
            };

            const req = https.request(options, (res) => {
                let data = '';
                res.on('data', chunk => { data += chunk; });
                res.on('end', () => {
                    try {
                        const parsed = JSON.parse(data);
                        if (parsed.ok) {
                            resolve(parsed.result);
                        } else {
                            reject(new Error(parsed.description || 'Telegram API Error'));
                        }
                    } catch (err) {
                        reject(err);
                    }
                });
            });

            req.on('error', (err) => { reject(err); });
            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Telegram API 请求超时'));
            });

            req.write(postData);
            req.end();
        });
    }

    /**
     * 发送文本消息 (支持 HTML 解析失败自动平滑降级至纯文本，确保高并发与特殊字符下绝不丢消息)
     */
    async sendMessage(chatId, text, extra = {}) {
        try {
            return await this.apiCall('sendMessage', {
                chat_id: chatId,
                text,
                parse_mode: 'HTML',
                ...extra
            });
        } catch (err) {
            console.error(`[Telegram Bot] 发送 HTML 消息失败 (chatId: ${chatId}):`, err.message);
            // 实体解析失败自动剥离标签重发，保证用户对话框绝不出现无响应
            if (err.message && (err.message.includes('parse entities') || err.message.includes('Bad Request'))) {
                try {
                    const plainText = text.replace(/<[^>]+>/g, '');
                    const cleanExtra = { ...extra };
                    delete cleanExtra.parse_mode;
                    return await this.apiCall('sendMessage', {
                        chat_id: chatId,
                        text: plainText,
                        ...cleanExtra
                    });
                } catch (retryErr) {
                    console.error(`[Telegram Bot] 纯文本降级重发失败:`, retryErr.message);
                }
            }
        }
    }

    /**
     * 编辑已有消息文本 (支持实体解析失败自动平滑降级)
     */
    async editMessageText(chatId, messageId, text, extra = {}) {
        try {
            return await this.apiCall('editMessageText', {
                chat_id: chatId,
                message_id: messageId,
                text,
                parse_mode: 'HTML',
                ...extra
            });
        } catch (err) {
            console.error(`[Telegram Bot] 编辑消息失败:`, err.message);
            if (err.message && (err.message.includes('parse entities') || err.message.includes('Bad Request'))) {
                try {
                    const plainText = text.replace(/<[^>]+>/g, '');
                    const cleanExtra = { ...extra };
                    delete cleanExtra.parse_mode;
                    return await this.apiCall('editMessageText', {
                        chat_id: chatId,
                        message_id: messageId,
                        text: plainText,
                        ...cleanExtra
                    });
                } catch (retryErr) {}
            }
        }
    }

    /**
     * 启动 Long Polling 监听
     */
    async startPolling() {
        if (!this.token) {
            console.log('ℹ️ [Telegram Bot] 未检测到 TELEGRAM_BOT_TOKEN，Bot 模块待机');
            return;
        }

        console.log('🤖 [Telegram Bot] 正在启动 Telegram 机器人轮询服务...');
        this.polling = true;

        try {
            const me = await this.apiCall('getMe');
            console.log(`✅ [Telegram Bot] 机器人已就绪: @${me.username} (${me.first_name})`);

            // 检查是否配置了外部 Webhook（支持 Render 等云平台无缝处理 Webhook 更新）
            const webhookUrl = process.env.WEBHOOK_URL || '';
            if (webhookUrl && webhookUrl.startsWith('https://')) {
                // Webhook 模式同样设置 Mini App 菜单入口。
                if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
                    await this.apiCall('setChatMenuButton', {
                        menu_button: { type: 'web_app', text: '☯️ 开启东方玄', web_app: { url: this.webAppUrl } }
                    }).catch(err => console.warn('[Telegram Bot] 设置 Mini App 菜单失败:', err.message));
                }
                const targetUrl = webhookUrl.endsWith('/webhook') ? webhookUrl : `${webhookUrl.replace(/\/+$/, '')}/webhook`;
                try {
                    await this.apiCall('setWebhook', {
                        url: targetUrl,
                        allowed_updates: ['message', 'callback_query', 'pre_checkout_query']
                    });
                    console.log(`✅ [Telegram Bot] Webhook 模式已启用: ${targetUrl}`);
                    this.polling = false;
                    return;
                } catch (whErr) {
                    console.warn('[Telegram Bot] setWebhook 异常，转为轮询模式:', whErr.message);
                }
            }

            try {
                await this.apiCall('deleteWebhook', { drop_pending_updates: false });
            } catch (wErr) {}

            // 设置机器人左下角与快捷命令菜单
            await this.apiCall('setMyCommands', {
                commands: [
                    { command: 'start', description: '开启 AI灵签 & 乾坤面板' },
                    { command: 'chouqian', description: '祈福求签（八大灵签）' },
                    { command: 'my', description: '查看我的功德档案与剩余次数' },
                    { command: 'daily', description: '每日祈福签到领功德积分' },
                    { command: 'buy', description: 'Stars 充值与 PRO 会员订阅' },
                    { command: 'admin', description: '管理后台快捷入口' },
                    { command: 'help', description: '查看使用指引' }
                ]
            }).catch(() => {});

            if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
                await this.apiCall('setChatMenuButton', {
                    menu_button: {
                        type: 'web_app',
                        text: '☯️ 开启东方玄',
                        web_app: { url: this.webAppUrl }
                    }
                }).catch(() => {});
            }

            this.pollLoop();
        } catch (err) {
            console.error('❌ [Telegram Bot] 初始化异常:', err.message);
            setTimeout(() => this.startPolling(), 5000);
        }
    }

    /**
     * 轮询循环
     */
    async pollLoop() {
        if (!this.polling) return;

        try {
            const updates = await this.apiCall('getUpdates', {
                offset: this.lastUpdateId + 1,
                timeout: 25,
                allowed_updates: ['message', 'callback_query', 'pre_checkout_query']
            });

            if (Array.isArray(updates) && updates.length > 0) {
                for (const update of updates) {
                    this.lastUpdateId = update.update_id;
                    await this.handleUpdate(update);
                }
            }
            this.pollLoop();
        } catch (err) {
            if (err.message && err.message.includes('webhook is active')) {
                console.warn('[Telegram Bot] 检测到外部 Webhook 仍然激活，正在自动清除 Webhook 以恢复轮询...');
                await this.apiCall('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
            } else if (err.message && !err.message.includes('timeout')) {
                console.warn('[Telegram Bot] 轮询异常 (3秒后重试):', err.message);
            }
            setTimeout(() => this.pollLoop(), 3000);
        }
    }

    /**
     * 派发更新事件
     */
    async handleUpdate(update) {
        try {
            if (update.message) {
                await this.handleMessage(update.message);
            } else if (update.callback_query) {
                await this.handleCallbackQuery(update.callback_query);
            } else if (update.pre_checkout_query) {
                await this.handlePreCheckoutQuery(update.pre_checkout_query);
            }
        } catch (e) {
            console.error('[Telegram Bot] 处理更新异常:', e);
        }
    }

    /**
     * 处理 Telegram Stars 预结算
     */
    async handlePreCheckoutQuery(query) {
        try {
            await this.apiCall('answerPreCheckoutQuery', {
                pre_checkout_query_id: query.id,
                ok: true
            });
        } catch (e) {
            console.error('[Telegram Stars] 预审核应答失败:', e.message);
        }
    }

    /**
     * 创建 Telegram Stars 发票链接
     */
    async createInvoiceLink(title, description, payload, starsAmount) {
        return await this.apiCall('createInvoiceLink', {
            title: title,
            description: description,
            payload: payload,
            currency: 'XTR',
            prices: [{ label: title, amount: parseInt(starsAmount, 10) }]
        });
    }

    /**
     * 处理支付成功回调
     */
    async handleSuccessfulPayment(msg) {
        const payment = msg.successful_payment;
        const chatId = msg.chat.id;
        const tgUser = msg.from;
        try {
            const payload = JSON.parse(payment.invoice_payload);
            const { userId, packageId, orderId } = payload;
            if (global.fulfillStarsOrder) {
                global.fulfillStarsOrder(userId || `tg_${tgUser.id}`, packageId, orderId || null, payment.telegram_payment_charge_id || null);
            }
            const user = this.getUser(tgUser);
            const successText = `🎉 <b>功德圆满！感谢善信布施！</b>\n\n` +
                `⭐️ 成功奉纳：<b>${payment.total_amount} Stars</b>\n` +
                `👤 缘主：${user.nickname || user.username || '居士'}\n` +
                `👑 身份权限：${user.isPro ? '🌟 PRO 尊享善信' : '普通居士'}\n` +
                `🎋 今日剩余求签：<b>${user.times} 次</b>\n` +
                `✨ 功德积分余额：<b>${user.points || 0} 积分</b>\n\n` +
                `您可在私聊直接发送 /chouqian 求签，或打开下方 Mini App 沉浸体验！`;

            const keyboard = [
                [{ text: '🎋 立即求签祈福', callback_data: 'menu_draw' }],
                [{ text: '📜 查看功德档案', callback_data: 'menu_profile' }]
            ];
            if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
                keyboard.unshift([{ text: '☯️ 进入 AI灵签 2.0 Mini App', web_app: { url: this.webAppUrl } }]);
            }

            await this.sendMessage(chatId, successText, {
                reply_markup: { inline_keyboard: keyboard }
            });
        } catch (e) {
            console.error('[Telegram Stars] 履约处理异常:', e.message);
        }
    }

    /**
     * 生成底部常驻回复菜单键盘 (ReplyKeyboardMarkup)
     */
    buildReplyKeyboard(user = null) {
        const isAdmin = user && (typeof this.isUserAdmin === 'function' ? this.isUserAdmin(user, { id: user.tgId }) : user.role === 'admin');
        const fourthRow = isAdmin
            ? [{ text: '👤 我的档案' }, { text: '🙏 每日签到' }, { text: '⚙️ 管理后台' }]
            : [{ text: '👤 我的档案' }, { text: '🙏 每日签到' }, { text: '📚 帮助' }];
        return {
            keyboard: [
                [{ text: '🎋 祈福求签' }, { text: '🔮 八字算命' }, { text: '💕 姻缘测算' }],
                [{ text: '✨ 紫微斗数' }, { text: '🌤️ 今日运势' }, { text: '🕐 吉时查询' }],
                [{ text: '🍼 取名能手' }, { text: '🧬 SBTI测试' }, { text: '⭐️ 功德充值与VIP' }],
                fourthRow
            ],
            resize_keyboard: true,
            is_persistent: true
        };
    }

    /**
     * 生成八大签种内联键盘 (2列排版)
     */
    buildFortuneSelectionKeyboard(user = null) {
        const keyboard = [];
        const config = this.getCurrentConfig();
        const settings = config.fortuneTypeSettings || {};

        for (let i = 0; i < this.CANONICAL_FORTUNES.length; i += 2) {
            const row = [];
            const f1 = this.CANONICAL_FORTUNES[i];
            const isPro1 = settings[f1.id]?.isPro ?? f1.defaultPro;
            row.push({
                text: `${f1.icon} ${f1.name}${isPro1 ? ' 💎PRO' : ''}`,
                callback_data: `select_draw_${f1.id}`
            });

            if (i + 1 < this.CANONICAL_FORTUNES.length) {
                const f2 = this.CANONICAL_FORTUNES[i + 1];
                const isPro2 = settings[f2.id]?.isPro ?? f2.defaultPro;
                row.push({
                    text: `${f2.icon} ${f2.name}${isPro2 ? ' 💎PRO' : ''}`,
                    callback_data: `select_draw_${f2.id}`
                });
            }
            keyboard.push(row);
        }

        const bottomRow = [
            { text: '📜 我的功德', callback_data: 'menu_profile' },
            { text: '⭐️ 功德充值', callback_data: 'menu_buy' }
        ];
        keyboard.push(bottomRow);

        if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
            keyboard.unshift([
                { text: '🔮 进入 Mini App 3D星环体验', web_app: { url: this.webAppUrl } }
            ]);
        }

        const isAdmin = user && (typeof this.isUserAdmin === 'function' ? this.isUserAdmin(user, { id: user.tgId }) : user.role === 'admin');
        if (isAdmin) {
            keyboard.push([{ text: '👑 管理后台控制台', callback_data: 'admin_refresh' }]);
        }

        return keyboard;
    }

    /**
     * 主消息分发
     */
    async handleMessage(msg) {
        if (msg.successful_payment) {
            await this.handleSuccessfulPayment(msg);
            return;
        }

        const chatId = msg.chat.id;
        const text = (msg.text || '').trim();
        const tgUser = msg.from;
        const user = this.getUser(tgUser);
        const userName = user.nickname || tgUser.first_name || '缘主';
        const hasWebAppUrl = typeof this.webAppUrl === 'string' && /^https:\/\//i.test(this.webAppUrl.trim());

        // 1. 优先检查该用户是否处于“等待用户输入解签问题”的状态
        if (this.userPendingQuestions.has(chatId) && !text.startsWith('/')) {
            const pending = this.userPendingQuestions.get(chatId);
            this.userPendingQuestions.delete(chatId);
            await this.executeAIInterpretation(chatId, pending.typeKey, pending.stickIndex, text, pending.messageId);
            return;
        }

        // 1.5 检查该用户是否处于“等待输入管理员认证口令”的状态
        if (this.pendingAdminAuth.has(chatId)) {
            if (text === '/cancel') {
                this.pendingAdminAuth.delete(chatId);
                await this.sendMessage(chatId, '已取消管理员身份认证。');
                return;
            }
            if (!text.startsWith('/')) {
                this.pendingAdminAuth.delete(chatId);
                const suppliedPass = text.trim().replace(/^["']|["']$/g, '');
                const config = this.getCurrentConfig();
                const adminPassword = (process.env.ADMIN_PASSWORD || config?.adminConfig?.adminPassword || 'admin888').trim().replace(/^["']|["']$/g, '');

                if (suppliedPass === adminPassword) {
                    user.role = 'admin';
                    user.isPro = true;
                    const tgIdStr = String(user.tgId || (tgUser && tgUser.id) || user.id.replace(/^tg_/, ''));
                    if (!config.adminConfig) config.adminConfig = { adminPassword, adminTelegramIds: [] };
                    if (!config.adminConfig.adminTelegramIds) config.adminConfig.adminTelegramIds = [];
                    if (!config.adminConfig.adminTelegramIds.map(String).includes(tgIdStr)) {
                        config.adminConfig.adminTelegramIds.push(tgIdStr);
                    }
                    if (typeof this.saveConfig === 'function') {
                        this.saveConfig(config);
                    }
                    if (typeof this.saveUsersData === 'function') {
                        const usersData = typeof this.getUsersData === 'function' ? this.getUsersData() : { users: {} };
                        if (usersData && usersData.users && usersData.users[user.id]) {
                            usersData.users[user.id].role = 'admin';
                            usersData.users[user.id].isPro = true;
                            this.saveUsersData(usersData);
                        }
                    }
                    await this.sendMessage(chatId, `🎉 <b>管理员口令验证成功！</b>\n已为您的账号（ID: <code>${tgIdStr}</code>）开通管理员权限并登记至白名单。`);
                    await this.handleAdminCommand(chatId, user, '/admin');
                    return;
                } else {
                    await this.sendMessage(chatId, `❌ <b>管理员认证失败</b>\n认证口令错误，未能解锁管理后台。\n如需重新验证，请发送 /admin 重试。`);
                    return;
                }
            }
        }

        // 2. 指令：/start
        if (text.startsWith('/start')) {
            // Mini App 作为 /start 首屏主入口；需由用户点击按钮打开（Telegram 平台限制）。
            const welcomeMsg = `<b>🏛️ 欢迎来到东方玄 · 易道乾坤</b>\n\n` +
                `🙏 善信【${userName}】，欢迎进入东方玄学灵性体验空间。\n\n` +
                (hasWebAppUrl
                    ? `📲 <b>首次使用，请按以下步骤打开 Mini App：</b>\n1️⃣ 点击本消息下方的「☯️ 开启东方玄 · 进入 Mini App」按钮。\n2️⃣ 在弹出的页面中确认打开，即可进入完整应用。\n3️⃣ 后续可点击聊天输入框旁的「☯️ 开启东方玄」菜单再次进入。\n\n`
                    : `⚠️ <b>Mini App 入口暂不可用</b>：服务端尚未取得有效的 HTTPS 应用地址，请稍后重试或联系管理员。\n\n`) +
                `✨ Mini App 内可体验灵签祈福、命理测算、星缘互动及个人中心。\n\n` +
                `您的身份：${user.isPro ? '🌟 PRO 尊享会员' : '普通用户'}｜功德积分：${user.points || 0}`;
            const welcomeKeyboard = [];
            if (hasWebAppUrl) {
                welcomeKeyboard.push([{ text: '☯️ 开启东方玄 · 进入 Mini App', web_app: { url: this.webAppUrl.trim() } }]);
                welcomeKeyboard.push([{ text: '🎋 直接祈福求签', callback_data: 'menu_draw' }]);
                welcomeKeyboard.push([{ text: '👤 查看我的档案', callback_data: 'menu_profile' }]);
            } else {
                welcomeKeyboard.push(...this.buildFortuneSelectionKeyboard(user));
            }
            await this.sendMessage(chatId, welcomeMsg, {
                reply_markup: { inline_keyboard: welcomeKeyboard }
            });
            return;
        }

        // 3. 指令：/chouqian, /draw, 祈福求签, 求签, 抽签, 灵签
        if (text.startsWith('/chouqian') || text.startsWith('/draw') || text.includes('求签') || text.includes('抽签') || text.includes('起签') || text.includes('灵签')) {
            await this.sendFortunePicker(chatId, user);
            return;
        }

        // 4. 指令：/my, /profile, 我的档案, 我的, 档案, 功德
        if (text.startsWith('/my') || text.startsWith('/profile') || text.includes('我的') || text.includes('档案') || text === '功德') {
            await this.sendUserProfile(chatId, user);
            return;
        }

        // 5. 指令：/daily, /qiandao, 每日签到, 签到, 祈福
        if (text.startsWith('/daily') || text.startsWith('/qiandao') || text.includes('签到') || text.includes('祈福')) {
            await this.handleDailyCheckIn(chatId, user);
            return;
        }

        // 6. 指令：/buy, /stars, /recharge, 功德充值与VIP, 充值, 开通pro
        if (text.startsWith('/buy') || text.startsWith('/stars') || text.startsWith('/recharge') || text.includes('充值') || text.includes('VIP') || text.includes('vip') || text.includes('Stars') || text.toLowerCase().includes('pro')) {
            await this.sendStarsRechargeMenu(chatId, user);
            return;
        }

        // 7. 指令：/admin (管理员后台)
        if (text.startsWith('/admin') || text === '⚙️ 管理后台' || text === '👑 管理后台' || text === '管理后台') {
            await this.handleAdminCommand(chatId, user, text);
            return;
        }

        // 8. 指令：/help, 帮助说明, 帮助
        if (text.startsWith('/help') || text.includes('帮助')) {
            const helpMsg = `<b>📖 AI灵签 指引与道家规制</b>\n\n` +
                `• <b>求签方式</b>：点击下方签种按钮或直接发送签种名称（如“观音”、“关帝”、“月老”、“财神”）即可请签。\n` +
                `• <b>古法掷筊</b>：抽取签木后，需以“一阴一阳之谓道”掷得圣筊方为应签。\n` +
                `• <b>AI 大师解签</b>：获圣筊后，可针对事业、财运、姻缘、健康等指定提问，AI 宗师将为您深入剖析。\n` +
                `• <b>指令大全</b>：\n` +
                `  - /chouqian ：抽取八方灵签\n` +
                `  - /my ：查看个人功德档案与剩余配额\n` +
                `  - /daily ：每日祈福签到领功德积分\n` +
                `  - /buy ：Telegram Stars 充值与 PRO 会员订阅\n` +
                `  - /admin ：管理后台 (管理员专享)\n\n` +
                `<i>诚心感应，有求必应。祝您所愿皆顺遂！</i>`;
            await this.sendMessage(chatId, helpMsg, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        // 9. 智能识别玄学服务键盘快捷按钮（八字/紫微/姻缘/运势/吉时/取名/SBTI）
        if (text.includes('八字算命') || text.startsWith('/bazi')) {
            await this.sendMessage(chatId, `🔮 <b>【八字算命 · 命理天机】</b>\n\n请发送您的姓名、出生年月日时和性别，例如：\n<code>张三 1990年5月15日 10:00 男</code>\n\n或点击下方进入 Mini App 体验全屏视觉推演：`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (text.includes('紫微斗数') || text.startsWith('/ziwei')) {
            await this.sendMessage(chatId, `✨ <b>【紫微斗数 · 十二宫推演】</b>\n\n请发送您的姓名、出生年月日时和性别，例如：\n<code>李四 1995年8月18日 14:00 女</code>\n\n系统将排布紫微命盘并由 AI 宗师剖析命宫主星与运势：`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (text.includes('姻缘测算') || text.startsWith('/yinyuan')) {
            await this.sendMessage(chatId, `💕 <b>【月老红线 · 姻缘测算】</b>\n\n请发送您（与对方）的姓名与生辰，例如：\n<code>男方 张三 1990-05-15 女方 李四 1992-08-20</code>\n\n天赐良缘，即刻推演：`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (text.includes('今日运势') || text.startsWith('/today')) {
            const todayStr = new Date().toISOString().slice(0, 10);
            await this.sendMessage(chatId, `🌤️ <b>【今日运势指南 · ${todayStr}】</b>\n\n• 吉神方位：东南（财神）、正南（喜神）\n• 宜：求嗣、祈福、交易、立券、安床\n• 忌：动土、破土、行丧、词讼\n\n💡 <i>心诚则灵，心安是福。点击下方八方名签即可请神指点迷津：</i>`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (text.includes('吉时查询') || text.startsWith('/jishi')) {
            await this.sendMessage(chatId, `🕐 <b>【天乙贵人 · 吉时查询】</b>\n\n今日大利吉时：\n• 辰时（07:00-09:00）天乙贵人，大吉\n• 巳时（09:00-11:00）福星高照，万事顺意\n• 未时（13:00-15:00）青龙入命，谋事有成`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (text.includes('取名能手') || text.startsWith('/qiming')) {
            await this.sendMessage(chatId, `🍼 <b>【易经名学 · 取名能手】</b>\n\n请发送宝宝姓氏、出生时间与性别，例如：\n<code>王 2026年3月1日 08:30 男</code>\n\n五行生克与音律吉庆全析：`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (text.includes('SBTI') || text.includes('疯狂指数') || text.startsWith('/sbti')) {
            await this.sendMessage(chatId, `🧬 <b>【SBTI 2026 疯狂指数个性测试】</b>\n\n6道防背题深度探测您的六维精神浓度！\n请打开 Mini App 或点击下方按键开启推演：`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        // 9.5 智能生辰八字/紫微推演输入识别 (如：张三 1990年5月15日 10:00 男 或 1995-08-18 14:00 女)
        const birthDateMatch = text.match(/\b(19\d{2}|20\d{2})[-年/\. ]\s*(\d{1,2})[-月/\. ]\s*(\d{1,2})/);
        if (birthDateMatch) {
            const year = parseInt(birthDateMatch[1], 10);
            const month = parseInt(birthDateMatch[2], 10);
            const day = parseInt(birthDateMatch[3], 10);
            const gender = text.includes('女') ? '坤造 (女)' : '乾造 (男)';

            const tiangan = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
            const dizhi = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];
            const shengxiao = ["鼠", "牛", "虎", "兔", "龙", "蛇", "马", "羊", "猴", "鸡", "狗", "猪"];
            const tgIdx = (year - 4) % 10;
            const dzIdx = (year - 4) % 12;
            const sx = shengxiao[(year - 4) % 12];
            const yearPillar = `${tiangan[tgIdx]}${dizhi[dzIdx]}年`;

            const baziSummary = `🔮 <b>【八字命盘 · 天机初显】</b>\n\n` +
                `👤 <b>命主生辰：</b> <code>${year}年${month}月${day}日</code>\n` +
                `⚧️ <b>性别造化：</b> ${gender}\n` +
                `🐉 <b>生肖干支：</b> ${sx}年 (${yearPillar})\n\n` +
                `✨ <b>命宫气象简评：</b>\n` +
                `此命根基深厚，得天干地支清吉之气。早年宜沉潜自守、广修善业；中晚岁禄马交驰，谋事必得贵人匡扶。\n\n` +
                `💡 <i>如需排布十二宫紫微星盘或抽取灵签解惑，请点击下方名签或进入 Mini App 体验：</i>`;

            await this.sendMessage(chatId, baziSummary, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        // 10. 智能识别关键词（八大签种）
        for (const [alias, realKey] of Object.entries(this.KEY_ALIASES)) {
            if (text.includes(alias)) {
                await this.initiateDrawFlow(chatId, user, realKey);
                return;
            }
        }

        // 11. 兜底回应并唤起八大签种
        const fallbackMsg = `善信 <b>${userName}</b>，心中若有惑，且敬请八方仙圣指点迷津。\n\n请在下方挑选欲请签种，或打开 Mini App 沉浸体验：`;
        await this.sendMessage(chatId, fallbackMsg, {
            reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
        });
    }

    /**
     * 发送签种挑选面板
     */
    async sendFortunePicker(chatId, user) {
        const text = `🎋 <b>【乾坤八卦 · 八方名签】</b>\n\n` +
            `神明威灵，万象昭彰。请缘主凝神静虑，从八大名签中挑选与您当下感应最深之神祇起签：\n\n` +
            `• <b>观音灵签</b>：消灾解难、家宅吉祥\n` +
            `• <b>关帝灵签</b>：百求百应、忠义决断\n` +
            `• <b>月老灵签</b>：千里姻缘、红线牵系\n` +
            `• <b>土地公签</b>：安居乐业、出入平安\n` +
            `• <b>黄大仙签</b>：指点前程、仙机造化\n` +
            `• <b>文昌帝君</b>：功名仕途、金榜题名 💎PRO\n` +
            `• <b>五路财神</b>：正偏偏财、商贾通达 💎PRO\n` +
            `• <b>本命太岁</b>：流年冲煞、化煞祈祥 💎PRO\n\n` +
            `<i>缘主剩余免费求签：${user.times} 次 | 功德积分：${user.points || 0}</i>`;

        await this.sendMessage(chatId, text, {
            reply_markup: {
                inline_keyboard: this.buildFortuneSelectionKeyboard(user)
            }
        });
    }

    /**
     * 查看用户个人档案
     */
    async sendUserProfile(chatId, user) {
        const config = this.getCurrentConfig();
        const isAdmin = typeof this.isUserAdmin === 'function' ? this.isUserAdmin(user, { id: user.tgId }) : user.role === 'admin';
        const roleLabel = isAdmin ? '👑 系统超级管理员' : (user.isPro ? '🌟 PRO 尊享善信' : '普通善信居士');
        const proExpireText = user.isPro ? (user.proExpireAt ? `至 ${user.proExpireAt.slice(0, 10)}` : '永久特权') : '未开通';

        const text = `📜 <b>【缘主功德档案】</b>\n\n` +
            `👤 <b>善信昵称：</b> ${user.nickname || user.username || '居士'}\n` +
            `🆔 <b>用户 ID：</b> <code>${user.id}</code>\n` +
            `🎖️ <b>修行阶位：</b> ${roleLabel}\n` +
            `👑 <b>PRO 有效期：</b> ${proExpireText}\n\n` +
            `🎋 <b>今日剩余求签：</b> <b>${user.times} 次</b>\n` +
            `✨ <b>当前功德积分：</b> <b>${user.points || 0} 分</b>\n` +
            `📜 <b>累计求签问卦：</b> <b>${user.totalDraws || 0} 次</b>\n` +
            `⏱️ <b>最近求签时辰：</b> ${user.lastDrawAt ? new Date(user.lastDrawAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '初来诚请'}\n\n` +
            `<i>提示：功德积分可用于求签次数用尽后抵扣（单次消耗 10 积分），或直接升级 PRO 畅享每日 20 次求签与独家专属签！</i>`;

        const keyboard = [
            [
                { text: '🎋 挑选签种起签', callback_data: 'menu_draw' },
                { text: '⭐️ 功德充值/开通PRO', callback_data: 'menu_buy' }
            ],
            [
                { text: '🙏 每日签到领功德', callback_data: 'act_daily_checkin' }
            ]
        ];

        if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
            keyboard.unshift([
                { text: '🔮 在 Mini App 中查看完整足迹', web_app: { url: this.webAppUrl } }
            ]);
        }

        await this.sendMessage(chatId, text, {
            reply_markup: { inline_keyboard: keyboard }
        });
    }

    /**
     * 每日签到领积分
     */
    async handleDailyCheckIn(chatId, user) {
        const today = new Date().toISOString().slice(0, 10);
        if (user.lastDailyCheckIn === today) {
            await this.sendMessage(chatId, `🙏 缘主今日已完成祈福签到！功德日积月累，明日诚心再来。\n当前功德积分：<b>${user.points || 0} 分</b>。`);
            return;
        }

        const awardPoints = 20;
        user.points = (user.points || 0) + awardPoints;
        user.lastDailyCheckIn = today;
        this.saveUser(user);

        const text = `🎉 <b>每日虔诚祈福 · 签到功德圆满！</b>\n\n` +
            `✨ 获得福报加持：<b>+${awardPoints} 功德积分</b>\n` +
            `💰 当前功德总计：<b>${user.points} 积分</b>\n` +
            `🎋 今日求签额度：<b>${user.times} 次</b>\n\n` +
            `心诚则灵，祝您今日福星高照、运势通达！`;

        const keyboard = [
            [{ text: '🎋 立即求签', callback_data: 'menu_draw' }],
            [{ text: '📜 我的档案', callback_data: 'menu_profile' }]
        ];

        await this.sendMessage(chatId, text, {
            reply_markup: { inline_keyboard: keyboard }
        });
    }

    /**
     * Telegram Stars 充值菜单
     */
    async sendStarsRechargeMenu(chatId, user) {
        const config = this.getCurrentConfig();
        const packages = config.starsPackages || [];
        if (!packages.length) {
            await this.sendMessage(chatId, '当前暂未开放功德套餐，请稍后再试或联系管理。');
            return;
        }

        let text = `⭐️ <b>【Telegram Stars 功德奉纳与特权尊享】</b>\n\n` +
            `善信可通过 Telegram Stars 快捷布施奉纳，即刻到账！\n` +
            `当前功德积分：<b>${user.points || 0}</b> | PRO 特权：${user.isPro ? '已开通' : '未开通'}\n\n` +
            `<b>请选择您要开通的功德套餐：</b>\n`;

        const keyboard = [];
        for (const pkg of packages) {
            text += `\n🔸 <b>${pkg.name}</b> (${pkg.stars} ⭐️)\n   <i>${pkg.description || ''}</i>\n`;
            keyboard.push([
                { text: `⭐️ 购买 ${pkg.name} (${pkg.stars} Stars)`, callback_data: `buy_pkg_${pkg.id}` }
            ]);
        }

        keyboard.push([
            { text: '🔙 返回主菜单', callback_data: 'menu_start' }
        ]);

        await this.sendMessage(chatId, text, {
            reply_markup: { inline_keyboard: keyboard }
        });
    }

    /**
     * 创建并发送 Stars 发票
     */
    async sendPackageInvoice(chatId, user, packageId) {
        const config = this.getCurrentConfig();
        const pkg = (config.starsPackages || []).find(p => p.id === packageId);
        if (!pkg) {
            await this.sendMessage(chatId, '所选套餐不存在或已下架。');
            return;
        }

        const orderId = `BOT_${Date.now()}_${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
        const payload = JSON.stringify({ userId: user.id, packageId: pkg.id, orderId, time: Date.now() });

        // 记录订单至数据库
        if (typeof this.getStarsOrders === 'function' && typeof this.saveStarsOrders === 'function') {
            const orders = this.getStarsOrders();
            orders.unshift({
                orderId,
                userId: user.id,
                userName: user.nickname || user.username || user.id,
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
            this.saveStarsOrders(orders);
        }

        try {
            await this.apiCall('sendInvoice', {
                chat_id: chatId,
                title: `AI灵签 · ${pkg.name}`,
                description: pkg.description || `开通 ${pkg.name}`,
                payload: payload,
                currency: 'XTR',
                prices: [{ label: pkg.name, amount: parseInt(pkg.stars, 10) }],
                provider_token: '' // Telegram Stars 必须置空
            });
        } catch (e) {
            console.error('[Telegram Stars] 发送发票失败:', e.message);
            await this.sendMessage(chatId, `⚠️ 生成 Stars 支付单异常：${e.message}\n请确认当前 Bot 是否已在 @BotFather 开启 Telegram Stars 支付支持。`);
        }
    }

    /**
     * 核心求签仪式流程：发起求签 -> 校验配额/PRO -> 抽取签木 -> 提示掷筊
     */
    async initiateDrawFlow(chatId, user, typeKey) {
        const canonical = this.CANONICAL_FORTUNES.find(f => f.id === typeKey) || this.CANONICAL_FORTUNES[0];
        const isProStick = this.isTypePro(typeKey);
        const config = this.getCurrentConfig();
        const pointsPerDraw = config.siteConfig?.pointsPerDraw || 10;
        const isAdmin = typeof this.isUserAdmin === 'function' ? this.isUserAdmin(user, { id: user.tgId }) : user.role === 'admin';

        // 1. 检查 PRO 签种鉴权
        if (isProStick && !user.isPro && !isAdmin) {
            // PRO 专属签：检查积分抵扣或提示充值
            if ((user.points || 0) < pointsPerDraw) {
                const text = `💎 <b>【${canonical.name}】为 PRO 尊享专属名签</b>\n\n` +
                    `此签汇聚上界文曲/武财神力，专为求学者、商贾与冲煞居士推演。\n` +
                    `• 当前身份：普通居士\n` +
                    `• 功德积分：<b>${user.points || 0} 分</b>（单次请示需 ${pointsPerDraw} 积分）\n\n` +
                    `建议您升级 <b>PRO 尊享会员</b> 或 <b>奉纳 Stars 充值功德积分</b> 后即可诚心求取！`;

                const keyboard = [
                    [{ text: '⭐️ 立即开通 PRO / 充值积分', callback_data: 'menu_buy' }],
                    [{ text: '🎋 挑选普通签种（观音/关帝/月老等）', callback_data: 'menu_draw' }]
                ];
                await this.sendMessage(chatId, text, {
                    reply_markup: { inline_keyboard: keyboard }
                });
                return;
            } else {
                // 积分充足，提示是否消耗积分请示
                const text = `💎 <b>【${canonical.name}】为 PRO 尊享专属名签</b>\n\n` +
                    `您当前为普通善信，但功德充盈（积分余额：<b>${user.points} 分</b>）。\n` +
                    `请问是否消耗 <b>${pointsPerDraw} 功德积分</b> 请示【${canonical.name}】？`;

                const keyboard = [
                    [{ text: `✨ 确认消耗 ${pointsPerDraw} 积分起签`, callback_data: `confirm_draw_${typeKey}_points` }],
                    [{ text: '⭐️ 直接开通 PRO 畅享', callback_data: 'menu_buy' }],
                    [{ text: '🔙 更换其他签种', callback_data: 'menu_draw' }]
                ];
                await this.sendMessage(chatId, text, {
                    reply_markup: { inline_keyboard: keyboard }
                });
                return;
            }
        }

        // 2. 常规签种或已具 PRO 权限：检查剩余免费次数与积分
        if (user.times <= 0 && !isAdmin) {
            if ((user.points || 0) < pointsPerDraw) {
                const text = `🎋 <b>今日免费求签福报已满</b>\n\n` +
                    `善信您好，今日免费求签次数已用尽（剩余 0 次），且功德积分不足（需 ${pointsPerDraw} 积分，当前 ${user.points || 0} 分）。\n\n` +
                    `您可通过以下方式继续求签推演：\n` +
                    `1. 参与 <b>每日签到</b> 领取功德积分（/daily）\n` +
                    `2. 奉纳 <b>Telegram Stars</b> 充值积分或升级 PRO（每日 20 次）`;

                const keyboard = [
                    [{ text: '⭐️ 充值积分 / 升级 PRO', callback_data: 'menu_buy' }],
                    [{ text: '🙏 每日签到领积分', callback_data: 'act_daily_checkin' }]
                ];
                await this.sendMessage(chatId, text, {
                    reply_markup: { inline_keyboard: keyboard }
                });
                return;
            } else {
                // 积分充足：根据业务规则严格先提醒用户、用户点击确认后才扣除积分并起签
                const text = `🎋 <b>今日免费求签福报已满</b>\n\n` +
                    `善信您好，今日免费求签次数已用尽（剩余 0 次）。\n` +
                    `本次请示【${canonical.name}】需要消耗 <b>${pointsPerDraw} 点功德积分</b>。\n\n` +
                    `• 当前剩余功德：<b>${user.points || 0} 积分</b>\n` +
                    `• 扣除后剩余：<b>${Math.max(0, (user.points || 0) - pointsPerDraw)} 积分</b>\n\n` +
                    `请点击下方按钮确认扣除积分并摇签：`;

                const keyboard = [
                    [{ text: `✨ 确认扣除 ${pointsPerDraw} 积分起签`, callback_data: `confirm_draw_${typeKey}_points` }],
                    [{ text: '⭐️ 开通 PRO 每日免费求签', callback_data: 'menu_buy' }],
                    [{ text: '❌ 取消', callback_data: 'menu_draw' }]
                ];
                await this.sendMessage(chatId, text, {
                    reply_markup: { inline_keyboard: keyboard }
                });
                return;
            }
        }

        // 3. 次数充足或具备管理员权限：正常执行摇签起运 (关键修复：确保点击灵签图标必获神签回应)
        await this.performStickDraw(chatId, user, typeKey, false);
    }

    /**
     * 抽取灵签并扣减配额/积分
     */
    async performStickDraw(chatId, user, typeKey, consumePoints = false) {
        const canonical = this.CANONICAL_FORTUNES.find(f => f.id === typeKey) || this.CANONICAL_FORTUNES[0];
        const config = this.getCurrentConfig();
        const pointsPerDraw = config.siteConfig?.pointsPerDraw || 10;
        const isAdmin = typeof this.isUserAdmin === 'function' ? this.isUserAdmin(user, { id: user.tgId }) : user.role === 'admin';

        // 扣除配额
        if (!isAdmin) {
            if (consumePoints || user.times <= 0) {
                user.points = Math.max(0, (user.points || 0) - pointsPerDraw);
            } else {
                user.times = Math.max(0, user.times - 1);
            }
            user.totalDraws = (user.totalDraws || 0) + 1;
            user.lastDrawAt = new Date().toISOString();
            this.saveUser(user);
        }

        // 取出签库
        const list = this.fortuneData[typeKey] || this.fortuneData['guanyin'] || [];
        if (!list.length) {
            await this.sendMessage(chatId, `抱歉，${canonical.name} 数据整理中，请挑选其他签种。`);
            return;
        }

        const randomIndex = Math.floor(Math.random() * list.length);
        const stick = list[randomIndex];
        const stickIdx = stick.index || (randomIndex + 1);

        const drawNotice = `🎋 <b>【${canonical.name}】乾坤摇签感应中...</b>\n\n` +
            `摇得签木：<b>第 ${stickIdx} 签 · ${stick.title || ''}</b>\n` +
            `吉凶预兆：<b>【${stick.level || '吉'}】</b>\n\n` +
            `📜 <b>诗曰：</b>\n<i>${(stick.poem || '').replace(/\n/g, '\n')}</i>\n\n` +
            `────────────────\n` +
            `⚖️ <b>【道家古法规制 · 掷筊定乾坤】</b>\n` +
            `凡求签必须掷得<b>【圣筊】</b>（一阴一阳，神人相通），方能断定神明确允此签！\n` +
            `若得笑筊（双阳朝天）或阴筊（双阴朝地），皆须遵示重新秉告或掷筊确认。\n\n` +
            `<i>请缘主净心肃穆，点击下方按钮古法掷筊：</i>`;

        const keyboard = [
            [
                { text: '🪙 虔诚掷筊 (确认此签)', callback_data: `toss_${typeKey}_${stickIdx}` }
            ],
            [
                { text: '🔄 重新摇签', callback_data: `select_draw_${typeKey}` },
                { text: '🔙 更换签种', callback_data: 'menu_draw' }
            ]
        ];

        await this.sendMessage(chatId, drawNotice, {
            reply_markup: { inline_keyboard: keyboard }
        });
    }

    /**
     * 古法掷筊逻辑处理 (圣筊 / 笑筊 / 阴筊)
     */
    async handleTossBlocks(chatId, user, typeKey, stickIndex) {
        const canonical = this.CANONICAL_FORTUNES.find(f => f.id === typeKey) || this.CANONICAL_FORTUNES[0];
        const r1 = Math.random() < 0.5 ? 'yang' : 'yin';
        const r2 = Math.random() < 0.5 ? 'yang' : 'yin';

        let resultName = '';
        let resultDesc = '';
        let isGranted = false;

        if (r1 !== r2) {
            resultName = '圣筊 (一阴一阳)';
            resultDesc = '✨ <b>神灵感应，允纳所求！</b>\n阴阳相济，大道相合，神明昭告：<b>此签真确！</b> 即刻为您呈启 AI 易学详断！';
            isGranted = true;
        } else if (r1 === 'yang' && r2 === 'yang') {
            resultName = '笑筊 (双阳面朝天)';
            resultDesc = '😄 <b>神明笑而不答，天机未定！</b>\n主心思未专、吉凶未明，或神明认为所问之事本不该问，宜诚心秉告再次掷筊。';
            isGranted = false;
        } else {
            resultName = '阴筊 (双阴面朝地)';
            resultDesc = '⚠️ <b>神明示警，意在不允！</b>\n示警当前时机未至、不可妄动，宜积德行善、正心克己，亦可重向仙师祈愿后再次掷筊。';
            isGranted = false;
        }

        const tossText = `🪙 <b>【古法掷筊仪式 · 感应结果】</b>\n\n` +
            `签位：<b>【${canonical.name}】第 ${stickIndex} 签</b>\n` +
            `筊象：<b>${resultName}</b>\n\n` +
            `${resultDesc}`;

        if (isGranted) {
            // 圣筊：引导用户输入具体问事事项，或点击按钮快速解签
            const keyboard = [
                [{ text: '🔮 综合全运精解', callback_data: `ai_ask_${typeKey}_${stickIndex}_all` }],
                [
                    { text: '💼 问事业功名', callback_data: `ai_ask_${typeKey}_${stickIndex}_career` },
                    { text: '💰 问正偏财运', callback_data: `ai_ask_${typeKey}_${stickIndex}_wealth` }
                ],
                [
                    { text: '💕 问姻缘情感', callback_data: `ai_ask_${typeKey}_${stickIndex}_love` },
                    { text: '🏥 问健康平安', callback_data: `ai_ask_${typeKey}_${stickIndex}_health` }
                ]
            ];
            if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
                keyboard.push([
                    { text: '📱 打开 Mini App 3D画卷解签', web_app: { url: this.webAppUrl } }
                ]);
            }

            const promptMsg = await this.sendMessage(chatId, tossText + `\n\n────────────────\n` +
                `<b>💡 请选择您想推演的方面，或直接在私聊输入您心中具体所求（例如：“今年换工作合适吗？”、“下半年财运如何？”）：</b>`, {
                reply_markup: { inline_keyboard: keyboard }
            });

            // 记录该 chatId 正在等待自定义文本输入
            if (promptMsg && promptMsg.message_id) {
                this.userPendingQuestions.set(chatId, {
                    typeKey,
                    stickIndex,
                    messageId: promptMsg.message_id,
                    timestamp: Date.now()
                });
            }
        } else {
            // 未获圣筊：提供重新掷筊或重新抽签
            const keyboard = [
                [{ text: '🪙 诚心再掷一次', callback_data: `toss_${typeKey}_${stickIndex}` }],
                [{ text: '🔄 重新摇筒求签', callback_data: `select_draw_${typeKey}` }],
                [{ text: '🔙 更换签种', callback_data: 'menu_draw' }]
            ];
            await this.sendMessage(chatId, tossText, {
                reply_markup: { inline_keyboard: keyboard }
            });
        }
    }

    /**
     * 调用大模型进行易学深度解签并呈现给用户
     */
    async executeAIInterpretation(chatId, typeKey, stickIndex, questionFocus = '综合全貌运势与吉凶福祸', originalMsgId = null) {
        const canonical = this.CANONICAL_FORTUNES.find(f => f.id === typeKey) || this.CANONICAL_FORTUNES[0];
        const list = this.fortuneData[typeKey] || this.fortuneData['guanyin'] || [];
        const stick = list.find(s => String(s.index) === String(stickIndex)) || list[0];

        // 发送“大师神会推演中”动态提示
        const waitMsg = await this.sendMessage(chatId, `🔮 <b>易学 AI 宗师正在为您开卦推演...</b>\n\n` +
            `• 灵签：${canonical.name} 第 ${stickIndex} 签\n` +
            `• 缘主所问：<i>${questionFocus}</i>\n` +
            `• 运理推演：参玄悟道，测算天干地支吉凶克应中，请稍候...`);

        try {
            let aiResult = null;
            if (typeof this.generateInterpretation === 'function') {
                const fortuneObj = {
                    ...stick,
                    type: typeKey
                };
                aiResult = await this.generateInterpretation(fortuneObj, questionFocus);
            }

            const poem = (stick.poem || '').replace(/\n/g, '\n');
            const level = stick.level || '吉';

            let resultHtml = '';
            if (aiResult) {
                resultHtml = `🎋 <b>【${canonical.name}】第 ${stickIndex} 签 · ${stick.title || ''}</b>\n\n` +
                    `⭐ <b>吉凶断位：</b> <b>【${level}】</b>\n` +
                    `🎯 <b>缘主专求：</b> <i>${questionFocus}</i>\n\n` +
                    `📜 <b>原诗曰：</b>\n<i>${poem}</i>\n\n` +
                    `────────────────\n` +
                    `✨ <b>【诗意总评】</b>\n${aiResult.shiYue || stick.shiYue || '吉星高照，顺天应人。'}\n\n` +
                    `⚔️ <b>【仙机指引】</b>\n${aiResult.xianJi || stick.xianJi || '谋事顺遂，待人宽厚必得善报。'}\n\n` +
                    `📖 <b>【历史典故】</b>\n${aiResult.dianGu || stick.dianGu || '自古诚心通神明，行善积德运亨通。'}\n\n` +
                    `🔮 <b>【易理玄机精断与行动指引】</b>\n${aiResult.interpretation || stick.interpretation || '此签示人修身养性，持重待机。善待机缘，必有贵人扶助。'}`;
            } else {
                // 传统典籍兜底解签
                resultHtml = `🎋 <b>【${canonical.name}】第 ${stickIndex} 签 · ${stick.title || ''}</b>\n\n` +
                    `⭐ <b>吉凶断位：</b> <b>【${level}】</b>\n` +
                    `🎯 <b>缘主专求：</b> <i>${questionFocus}</i>\n\n` +
                    `📜 <b>原诗曰：</b>\n<i>${poem}</i>\n\n` +
                    `────────────────\n` +
                    `✨ <b>【诗意总评】</b>\n${stick.shiYue || '签诗蕴含吉凶玄机，行善积德天必佑之。'}\n\n` +
                    `⚔️ <b>【仙机断语】</b>\n${stick.xianJi || stick.meaning || '谋事顺天应时，待人宽厚自得安康。'}\n\n` +
                    `📖 <b>【签文故事】</b>\n${stick.dianGu || '自古诚意通神明，心正何愁运不通。'}\n\n` +
                    `🔮 <b>【传统古传秘典详断】</b>\n${stick.interpretation || stick.modern_explanation || '此签示人修身养性，持重待机。若遇困惑，宜沉着应对，莫争一时之长短，福慧自增。'}`;
            }

            const keyboard = [
                [
                    { text: '🎋 再次求签', callback_data: `select_draw_${typeKey}` },
                    { text: '📜 个人档案', callback_data: 'menu_profile' }
                ],
                [
                    { text: '⭐️ 奉纳功德 (Stars 充值)', callback_data: 'menu_buy' }
                ]
            ];
            if (this.webAppUrl && this.webAppUrl.startsWith('https://')) {
                keyboard.unshift([
                    { text: '🖼️ 打开 Mini App 生成高清画卷保存分享', web_app: { url: this.webAppUrl } }
                ]);
            }

            // 更新或发送结果
            if (waitMsg && waitMsg.message_id) {
                await this.editMessageText(chatId, waitMsg.message_id, resultHtml, {
                    reply_markup: { inline_keyboard: keyboard }
                });
            } else {
                await this.sendMessage(chatId, resultHtml, {
                    reply_markup: { inline_keyboard: keyboard }
                });
            }
        } catch (err) {
            console.error('[Telegram Bot] AI 解签处理异常:', err);
            await this.sendMessage(chatId, `解签推演过程中灵气波动，请稍后再试。`);
        }
    }

    /**
     * 管理员快捷控制与指令处理
     */
    async handleAdminCommand(chatId, user, cmdText) {
        const config = this.getCurrentConfig();
        const adminPassword = (process.env.ADMIN_PASSWORD || config?.adminConfig?.adminPassword || 'admin888').trim().replace(/^["']|["']$/g, '');
        const adminIds = (config?.adminConfig?.adminTelegramIds || []).map(String).filter(Boolean);
        const userTgId = String(user?.tgId || user?.id?.replace(/^tg_/, '') || '');

        let isAdmin = (typeof this.isUserAdmin === 'function' ? this.isUserAdmin(user, { id: user.tgId }) : user.role === 'admin');
        if (!isAdmin && userTgId && adminIds.includes(userTgId)) {
            isAdmin = true;
            user.role = 'admin';
        }

        // 解析是否在指令中直接附带了密码：例如 /admin mypassword
        const parts = (cmdText || '').trim().split(/\s+/);
        const suppliedPass = parts.length > 1 ? parts.slice(1).join(' ').trim().replace(/^["']|["']$/g, '') : null;

        if (!isAdmin) {
            // 1. 如果用户在指令中直接附带了口令
            if (suppliedPass) {
                if (suppliedPass === adminPassword) {
                    isAdmin = true;
                    user.role = 'admin';
                    user.isPro = true;
                    if (!config.adminConfig) config.adminConfig = { adminPassword, adminTelegramIds: [] };
                    if (!config.adminConfig.adminTelegramIds) config.adminConfig.adminTelegramIds = [];
                    if (userTgId && !config.adminConfig.adminTelegramIds.map(String).includes(userTgId)) {
                        config.adminConfig.adminTelegramIds.push(userTgId);
                    }
                    if (typeof this.saveConfig === 'function') {
                        this.saveConfig(config);
                    }
                    if (typeof this.saveUsersData === 'function') {
                        const usersData = typeof this.getUsersData === 'function' ? this.getUsersData() : { users: {} };
                        if (usersData && usersData.users && usersData.users[user.id]) {
                            usersData.users[user.id].role = 'admin';
                            usersData.users[user.id].isPro = true;
                            this.saveUsersData(usersData);
                        }
                    }
                    await this.sendMessage(chatId, `🎉 <b>管理员口令验证成功！</b>\n已为您的账号（ID: <code>${userTgId}</code>）开通管理员权限并登记至白名单。\n\n`);
                } else {
                    await this.sendMessage(chatId, '❌ <b>管理员认证失败</b>\n认证口令不正确，请核对后重试。\n<i>（您也可以直接输入 /admin 然后根据提示输入口令）</i>');
                    return;
                }
            } else {
                // 2. 如果未附带口令，进入等待输入口令状态（绝对不提示任何默认口令）
                this.pendingAdminAuth.set(chatId, { userId: user.id, timestamp: Date.now() });
                await this.sendMessage(chatId, '🔐 <b>AI灵签 · 管理员身份认证</b>\n\n检测到您尚未激活管理员权限。\n\n<b>请输入管理员认证口令以解锁后台：</b>\n<i>（请直接回复您的口令，或发送 /cancel 取消）</i>');
                return;
            }
        }

        const usersData = typeof this.getUsersData === 'function' ? this.getUsersData() : { users: {} };
        const ordersData = typeof this.getStarsOrders === 'function' ? this.getStarsOrders() : [];
        const totalUsers = Object.keys(usersData.users || {}).length;
        const paidOrders = ordersData.filter(o => o.status === 'PAID');
        const totalStars = paidOrders.reduce((sum, o) => sum + (Number(o.starsAmount) || 0), 0);

        const adminText = `👑 <b>【AI灵签 · 管理后台快捷控制台】</b>\n\n` +
            `尊敬的管理员 <b>${user.nickname || user.username || user.id}</b>：\n\n` +
            `📊 <b>系统实时运行概览：</b>\n` +
            `• 注册总缘主数：<b>${totalUsers} 位</b>\n` +
            `• 财务订单总计：<b>${ordersData.length} 笔</b> (已成交 <b>${paidOrders.length} 笔</b>)\n` +
            `• 累计收益流水：<b>${totalStars} Stars</b> ⭐️\n` +
            `• 数据库状态：${this.db?.getStatus ? (this.db.getStatus().connected ? '🟢 PostgreSQL 外部云端已连接' : '🟡 本地 JSON 持久化模式') : '🟢 正常'}\n\n` +
            `⚙️ <b>快捷管理动作：</b>\n` +
            `点击下方按钮可进入 Web 端完整控制台，或执行即时数据管理。`;

        const keyboard = [];
        if (this.webAppUrl) {
            const adminWebUrl = this.webAppUrl.replace(/\/$/, '') + '/admin';
            keyboard.push([
                { text: '🖥️ 打开 Web 管理后台 (完整管理看板)', url: adminWebUrl }
            ]);
        }
        keyboard.push([
            { text: '🔄 刷新系统统计', callback_data: 'admin_refresh' },
            { text: '📜 查看最近财务订单', callback_data: 'admin_view_orders' }
        ]);
        keyboard.push([
            { text: '🔙 返回用户界面', callback_data: 'menu_start' }
        ]);

        await this.sendMessage(chatId, adminText, {
            reply_markup: { inline_keyboard: keyboard }
        });
    }

    /**
     * 处理 Telegram Callback Query 内联按钮点击
     */
    async handleCallbackQuery(query) {
        if (!query) return;
        const chatId = (query.message && query.message.chat) ? query.message.chat.id : (query.from ? query.from.id : null);
        if (!chatId) return;

        const data = query.data || '';
        const tgUser = query.from || {};
        const user = this.getUser(tgUser);

        // 无论如何，第一时间应答 callback_query，消除客户端按钮加载小圆圈
        await this.apiCall('answerCallbackQuery', {
            callback_query_id: query.id
        }).catch(() => {});

        // 1. 导航菜单与充值签到
        if (data === 'menu_start' || data === 'start') {
            await this.sendMessage(chatId, `<b>🙏 AI灵签 2.0 乾坤面板</b>\n请选择您要进行的祈福：`, {
                reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
            });
            return;
        }

        if (data === 'menu_draw' || data === 'chouqian') {
            await this.sendFortunePicker(chatId, user);
            return;
        }

        if (data === 'menu_profile' || data === 'my') {
            await this.sendUserProfile(chatId, user);
            return;
        }

        if (data === 'menu_buy' || data === 'cmd_buy' || data === 'buy_vip') {
            await this.sendStarsRechargeMenu(chatId, user);
            return;
        }

        if (data === 'act_daily_checkin' || data === 'daily_sign') {
            await this.handleDailyCheckIn(chatId, user);
            return;
        }

        if (data === 'confirm_service_deduct') {
            await this.sendMessage(chatId, `✅ <b>积分扣除与测算已确认</b>\n宗师正在调谐五行八卦为缘主推演天机...`);
            return;
        }

        if (data === 'cancel_service_deduct') {
            await this.sendMessage(chatId, `❌ <b>已取消本次测算</b>\n未扣除任何功德积分，善信可随时重新测算。`);
            return;
        }

        // 2. 选择签种起签：select_draw_${typeKey}
        if (data.startsWith('select_draw_')) {
            const typeKey = data.replace('select_draw_', '');
            await this.initiateDrawFlow(chatId, user, typeKey);
            return;
        }

        // 3. 积分确认起签：confirm_draw_${typeKey}_points
        if (data.startsWith('confirm_draw_') && data.endsWith('_points')) {
            const typeKey = data.replace('confirm_draw_', '').replace('_points', '');
            await this.performStickDraw(chatId, user, typeKey, true);
            return;
        }

        // 4. 掷筊验证：toss_${typeKey}_${stickIndex}
        if (data.startsWith('toss_')) {
            const parts = data.split('_');
            const typeKey = parts[1];
            const stickIndex = parts[2];
            await this.handleTossBlocks(chatId, user, typeKey, stickIndex);
            return;
        }

        // 5. 快速 AI 提问方向：ai_ask_${typeKey}_${stickIndex}_${aspect}
        if (data.startsWith('ai_ask_')) {
            const parts = data.split('_');
            const typeKey = parts[2];
            const stickIndex = parts[3];
            const aspect = parts[4] || 'all';

            const aspectMap = {
                'all': '近期全貌综合运势与吉凶趋向',
                'career': '职场事业、晋升谋求与商机决断',
                'wealth': '正财偏财、求财商道与财帛增益',
                'love': '姻缘情感、婚恋归宿与人际善缘',
                'health': '身体康健、平安禳灾与身心养息'
            };
            const question = aspectMap[aspect] || '近期综合运势推演';
            // 清理可能存在的挂起提问状态
            this.userPendingQuestions.delete(chatId);
            await this.executeAIInterpretation(chatId, typeKey, stickIndex, question, (query.message && query.message.message_id) ? query.message.message_id : null);
            return;
        }

        // 6. 购买套餐：buy_pkg_${packageId}
        if (data.startsWith('buy_pkg_')) {
            const packageId = data.replace('buy_pkg_', '');
            await this.sendPackageInvoice(chatId, user, packageId);
            return;
        }

        // 7. 管理员动作
        if (data === 'admin_refresh') {
            await this.handleAdminCommand(chatId, user, '/admin');
            return;
        }

        if (data === 'admin_view_orders') {
            const orders = typeof this.getStarsOrders === 'function' ? this.getStarsOrders() : [];
            const recent = orders.slice(0, 5);
            if (!recent.length) {
                await this.sendMessage(chatId, '当前暂无任何 Stars 订单记录。');
                return;
            }
            let listText = `📋 <b>【最近 5 笔 Stars 财务订单】</b>\n\n`;
            for (const o of recent) {
                const statusEmoji = o.status === 'PAID' ? '✅' : '⏳';
                listText += `${statusEmoji} <code>${o.orderId}</code>\n` +
                    `缘主: ${o.userName} | 套餐: ${o.packageName}\n` +
                    `金额: <b>${o.starsAmount} Stars</b> | 状态: ${o.status}\n` +
                    `时间: ${o.createdAt ? o.createdAt.slice(0, 19).replace('T', ' ') : '—'}\n\n`;
            }
            await this.sendMessage(chatId, listText, {
                reply_markup: {
                    inline_keyboard: [[{ text: '🔙 返回后台看板', callback_data: 'admin_refresh' }]]
                }
            });
            return;
        }

        // 8. 兜底回复：未明确匹配的回调绝不静默无反应
        await this.sendMessage(chatId, `🙏 善信，已收到您的操作指引。请选择您要进行的祈福或测算：`, {
            reply_markup: { inline_keyboard: this.buildFortuneSelectionKeyboard() }
        });
    }
}

module.exports = TelegramBotManager;
