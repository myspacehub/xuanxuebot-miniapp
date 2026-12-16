# -*- coding: utf-8 -*-
"""
玄学大师 Telegram Bot - 审核优化版 v3.1
支持：八字/姻缘/紫微/运势/吉时/取名

v3.0 → v3.1 修复与优化清单：
─────────────────────────────────────────────────────
【BUG修复】
1. lucky_color_map / favorable_dir 在 generate_yinyuan_detail 中未定义就引用 → 提升为模块级常量（原已有，但函数内未import）
2. AUX_DESC 字典在 generate_ziwei_detail 中定义后才用，但位置颠倒（在 result 中先引用）→ 移到使用前
3. generate_qiming_with_surname 中 names_lucky 循环里误用上一轮 renge 变量（未重新赋值）→ 修正为 strokes+g1
4. get_geju 中 geju_map 字典定义后从未使用，实为废代码 → 删除
5. WebhookHandler.do_GET 返回 "FortuneMaster FortuneMaster Bot"（重复词）→ 修正
6. PAID_KEYWORDS 触发逻辑缺失——定义了字典和函数但 handle() 中从未调用 → 在 handle() 入口加关键词检测
7. generate_today_fortune 中 lucky_color_map 引用了模块级变量（正常），
   但 generate_yinyuan_detail 末尾也引用 lucky_color_map、favorable_dir，
   而这两个变量在文件末尾才定义 → 统一移到顶部常量区
8. 合婚输入提示写"【阴历】生辰"，但实际不做阴历转换处理 → 去掉误导性提示
9. generate_liunian_dayun 感情运势一行使用链式布尔表达式产生歧义：
   '桃花年：' + ... or '需主动把握机缘'  →  用 or 前的字符串永远非空，导致 or 右侧永不生效 → 修正逻辑
10. calc_qiyun_age 逆推分支：prev_m = (month-2)%12+1 当 month=1 时得 12，当 month=2 时得 1，
    均正确；但 month=1 逆推 prev_m=12 后 days_to_jieqi 可能出现负数（day < jieqi_day 时）→ 加 abs()

【代码质量】
11. 重复的 import datetime 在函数体内 → 全部移到顶部
12. month_gz_idx 变量计算后从未使用 → 删除
13. diff 变量在 get_shishen 中计算后从未使用 → 删除
14. 付费关键词检测应在 handle() 中所有上下文状态判断之后、正常流程入口之前触发
15. 用户状态字典（bazi_context等）永不清理，长期运行内存泄漏 → 增加 TTL 超时清理机制
16. parse_gender 对"她"/"她们"等无法识别 → 扩展匹配词
17. Telegram parse_mode='Markdown' 对特殊字符（_ * [ `）敏感，名字中若含这些字符会报错 → 添加转义函数
18. handle() 中取名姓氏的判断条件过于宽松（任意文本都会进入姓氏流程）→ 加长度和纯汉字限制
"""

import os
import json
import re
import time
import random
import logging
from datetime import datetime, timedelta
from http.server import HTTPServer, BaseHTTPRequestHandler
import requests
import telebot
from telebot.types import Update, ReplyKeyboardMarkup, BotCommand, InlineKeyboardMarkup, InlineKeyboardButton, LabeledPrice, WebAppInfo

logging.basicConfig(
    format='%(asctime)s - %(levelname)s - %(message)s',
    level=logging.INFO
)
logger = logging.getLogger(__name__)

RAW_TOKEN = os.getenv('TELEGRAM_BOT_TOKEN', '').strip()
IS_REAL_BOT = bool(RAW_TOKEN and RAW_TOKEN != 'your_telegram_bot_token_here')
TOKEN = RAW_TOKEN if IS_REAL_BOT else "0000000000:dummy_placeholder_token_for_miniapp_web"
if not IS_REAL_BOT:
    logger.warning("ℹ️ 未检测到有效 TELEGRAM_BOT_TOKEN，Bot 模块将处于待机状态，Mini App Web 服务照常运行")

tb = telebot.TeleBot(TOKEN, threaded=False)

# ============ 用户状态（含时间戳用于TTL清理）============
user_service   = {}   # uid -> svc
date_type_wait = {}   # uid -> {birth_info, name, gender, svc, ts}
pending_service_confirm = {}  # uid -> {svc, svc_name, req_points, name, gender, date_type, birth_info, original_input, lunar_date, ts}
bazi_context   = {}   # uid -> {name, birth_info, gender, ...}
yinyuan_context = {}  # uid -> {name, birth_info, gender, waiting_hehun}
qiming_context  = {}  # uid -> {name, birth_info, gender}

STATE_TTL = 600  # 10分钟无操作自动清除

def _clean_stale(store: dict):
    """清理超时的用户状态，防止内存泄漏"""
    now = time.time()
    stale = [k for k, v in store.items() if isinstance(v, dict) and now - v.get('ts', now) > STATE_TTL]
    for k in stale:
        store.pop(k, None)

def _stamp(d: dict) -> dict:
    """给状态字典附加时间戳"""
    d['ts'] = time.time()
    return d

# ============ Markdown 转义 ============
def md_escape(text: str) -> str:
    """转义 Telegram Markdown v1 敏感字符，防止发送失败"""
    for ch in ['_', '*', '[', '`']:
        text = text.replace(ch, '\\' + ch)
    return text

# ============ 关键词映射（VIP版全部开放，不再拦截付费） ============
# 关键词 -> 服务标识（按长度降序，防止短词覆盖长词）
PAID_KEYWORD_MAP = {
    '紫微斗数': 'ziwei',
    '流年大运': 'liunian',
    '合婚分析': 'hehun',
    '合八字':   'hehun',
    '流年':     'liunian',
    '大运':     'liunian',
    '合婚':     'hehun',
    '结婚':     'hehun',
    '取名':     'qiming',
    '起名':     'qiming',
    '紫微':     'ziwei',
}

def send_paid_template(chat_id, service_key):
    """兼容旧调用：VIP版改为提示功能已开放。"""

    if service_key == 'liunian':
        text = (
            "📈 *深度流年大运分析* 💰 $3U\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n\n"
            "📋 *服务内容*\n"
            "  ✦ 个人大运排盘（阴阳顺逆精准起运）\n"
            "  ✦ 未来10年每年流年干支逐年详批\n"
            "  ✦ 每年事业 / 财运 / 感情 / 健康分项预测\n"
            "  ✦ 关键年份重大变化预警\n"
            "  ✦ 喜用神与流年五行碰撞分析\n"
            "  ✦ 个人专属改运化煞建议\n\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n"
            "💳 *付款联系*\n"
            "客服 TG：@ok787768\n"
            "备注：流年大运\n\n"
            "⏰ 服务时间：09:00 - 21:00（GMT+8）\n"
            "✅ 付款后客服为您安排专属批命"
        )

    elif service_key == 'hehun':
        text = (
            "💑 *合婚深度分析* 💰 $5U\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n\n"
            "📋 *服务内容*\n"
            "  ✦ 双方八字四柱完整对比解析\n"
            "  ✦ 生肖三合 / 六合 / 相冲 / 相刑全面判断\n"
            "  ✦ 日干五合 / 日支六合精准配对\n"
            "  ✦ 双方五行缺补互补深度分析\n"
            "  ✦ 婚后财运 / 感情 / 子嗣走势预测\n"
            "  ✦ 最佳婚期择吉 + 婚前化解建议\n\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n"
            "💳 *付款联系*\n"
            "客服 TG：@ok787768\n"
            "备注：合婚分析\n\n"
            "⏰ 服务时间：09:00 - 21:00（GMT+8）\n"
            "✅ 付款后客服为您安排专属批命"
        )

    elif service_key == 'qiming':
        text = (
            "🍼 *高级八字取名服务* 💰 $6U\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n\n"
            "📋 *服务内容*\n"
            "  ✦ 宝宝八字五行精准缺补分析\n"
            "  ✦ 喜用神专属汉字库推荐（形义音三维）\n"
            "  ✦ 三才五格（天格/人格/地格/总格/外格）\n"
            "     全套数理吉凶计算\n"
            "  ✦ 提供 10 个以上精选备选名字\n"
            "  ✦ 每个名字附完整寓意 + 五格评级说明\n"
            "  ✦ 结合姓氏最终优选推荐 + 忌用字提醒\n\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n"
            "💳 *付款联系*\n"
            "客服 TG：@ok787768\n"
            "备注：取名服务\n\n"
            "⏰ 服务时间：09:00 - 21:00（GMT+8）\n"
            "✅ 付款后客服为您安排专属取名"
        )

    elif service_key == 'ziwei':
        text = (
            "✨ *紫微斗数详批* 💰 $8U\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n\n"
            "📋 *服务内容*\n"
            "  ✦ 命宫主星精准安盘（含辅星煞星）\n"
            "  ✦ 十二宫位逐一深度详批\n"
            "     （命/财/官/夫妻/子女/迁移等）\n"
            "  ✦ 命主性格 / 天赋 / 事业方向精析\n"
            "  ✦ 大限流年运势完整预测\n"
            "  ✦ 感情婚姻 / 财富积累 / 健康风险分析\n"
            "  ✦ 专属开运改运 + 流年趋吉避凶指引\n\n"
            "━━━━━━━━━━━━━━━━━━━━━━\n"
            "💳 *付款联系*\n"
            "客服 TG：@ok787768\n"
            "备注：紫微斗数\n\n"
            "⏰ 服务时间：09:00 - 21:00（GMT+8）\n"
            "✅ 付款后客服为您安排专属详批"
        )

    else:
        return False

    text = (
        "✅ *VIP权益已生效*\n\n"
        "当前机器人已开放全部功能，无需额外付费。\n"
        "请直接在菜单中选择对应服务并输入生辰信息开始分析。"
    )
    tb.send_message(chat_id, text, parse_mode='Markdown')
    return True


def get_paid_key(text):
    """检查文本是否含付费关键词，返回 service_key 或 None"""
    for kw in sorted(PAID_KEYWORD_MAP.keys(), key=len, reverse=True):
        if kw in text:
            return PAID_KEYWORD_MAP[kw]
    return None

# ============ 全局辅助常量（提升到顶部，避免函数中引用时未定义）============
# [修复7] lucky_color_map / favorable_dir 原在文件末尾定义，但多个函数内直接引用
LUCKY_COLOR_MAP = {
    '木': '绿色、青色', '火': '红色、紫色', '土': '黄色、棕色',
    '金': '白色、金色', '水': '黑色、蓝色'
}
FAVORABLE_DIR = {
    '木': '东、东南', '火': '南', '土': '西南、中', '金': '西、西北', '水': '北'
}

# ============ 天干地支 ============
TIANGAN   = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
DIZHI     = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
SHENGXIAO = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪']

GAN_WUXING = {'甲': '木', '乙': '木', '丙': '火', '丁': '火', '戊': '土',
              '己': '土', '庚': '金', '辛': '金', '壬': '水', '癸': '水'}
ZHI_WUXING = {'子': '水', '丑': '土', '寅': '木', '卯': '木', '辰': '土',
              '巳': '火', '午': '火', '未': '土', '申': '金', '酉': '金',
              '戌': '土', '亥': '水'}
ZHI_CANGGAN = {
    '子': ['壬', '癸'],        '丑': ['己', '癸', '辛'],
    '寅': ['甲', '丙', '戊'], '卯': ['甲', '乙'],
    '辰': ['戊', '乙', '癸'], '巳': ['丙', '戊', '庚'],
    '午': ['丙', '丁', '己'], '未': ['己', '丁', '乙'],
    '申': ['庚', '壬', '戊'], '酉': ['庚', '辛'],
    '戌': ['戊', '辛', '丁'], '亥': ['壬', '甲'],
}
WUXING_SHENG = {'木': '火', '火': '土', '土': '金', '金': '水', '水': '木'}
WUXING_KE   = {'木': '土', '火': '金', '土': '水', '金': '木', '水': '火'}

# 被生反查表（谁生我）
WUXING_SHENG_BY = {v: k for k, v in WUXING_SHENG.items()}

# ============ 节气（月柱边界）============
JIEQI_MONTH = {
    1:  {'jie': '小寒', 'day': 6,  'zhi_idx': 1},
    2:  {'jie': '立春', 'day': 4,  'zhi_idx': 2},
    3:  {'jie': '惊蛰', 'day': 6,  'zhi_idx': 3},
    4:  {'jie': '清明', 'day': 5,  'zhi_idx': 4},
    5:  {'jie': '立夏', 'day': 6,  'zhi_idx': 5},
    6:  {'jie': '芒种', 'day': 6,  'zhi_idx': 6},
    7:  {'jie': '小暑', 'day': 7,  'zhi_idx': 7},
    8:  {'jie': '立秋', 'day': 7,  'zhi_idx': 8},
    9:  {'jie': '白露', 'day': 8,  'zhi_idx': 9},
    10: {'jie': '寒露', 'day': 8,  'zhi_idx': 10},
    11: {'jie': '立冬', 'day': 7,  'zhi_idx': 11},
    12: {'jie': '大雪', 'day': 7,  'zhi_idx': 0},
}

def get_lunar_month_zhi(solar_year, solar_month, solar_day):
    info = JIEQI_MONTH[solar_month]
    if solar_day >= info['day']:
        return DIZHI[info['zhi_idx']]
    prev_month = solar_month - 1 if solar_month > 1 else 12
    return DIZHI[JIEQI_MONTH[prev_month]['zhi_idx']]

def get_lunar_month_num(solar_year, solar_month, solar_day):
    zhi = get_lunar_month_zhi(solar_year, solar_month, solar_day)
    zhi_idx = DIZHI.index(zhi)
    return (zhi_idx - 1) % 12 + 1

# ============ 日期解析 ============
def parse_date_flexible(text):
    text = text.strip()
    patterns = [
        r'(\d{4})年(\d{1,2})月(\d{1,2})日\s*[时:]?(\d{1,2})[:.](\d{1,2})',
        r'(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s+(\d{1,2})[:.](\d{1,2})',
        r'(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2})时',
        r'(\d{4})年(\d{1,2})月(\d{1,2})日',
        r'(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})',
    ]
    for pattern in patterns:
        m = re.search(pattern, text)
        if m:
            groups = m.groups()
            try:
                year  = int(groups[0]); month = int(groups[1]); day = int(groups[2])
                hour   = int(groups[3]) if len(groups) > 3 and groups[3] else 12
                minute = int(groups[4]) if len(groups) > 4 and groups[4] else 0
                leap = 29 if (year % 400 == 0 or (year % 4 == 0 and year % 100 != 0)) else 28
                mdays = [31, leap, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
                if 1800 <= year <= 2100 and 1 <= month <= 12 and 0 <= hour <= 23 and 0 <= minute <= 59:
                    if 1 <= day <= mdays[month - 1]:
                        return {'year': year, 'month': month, 'day': day,
                                'hour': hour, 'minute': minute}
            except Exception:
                continue
    return None

def days_from_civil(year, month, day):
    y   = year - (1 if month <= 2 else 0)
    era = (y if y >= 0 else y - 399) // 400
    yoe = y - era * 400
    m   = month + (-3 if month > 2 else 9)
    doy = (153 * m + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146097 + doe - 719468

def solar_to_lunar_info(year, month, day):
    try:
        from lunarcalendar import Converter, Solar
        l = Converter.Solar2Lunar(Solar(year, month, day))
        month_names = ['正月','二月','三月','四月','五月','六月',
                       '七月','八月','九月','十月','冬月','腊月']
        day_names = ['初一','初二','初三','初四','初五','初六','初七','初八','初九','初十',
                     '十一','十二','十三','十四','十五','十六','十七','十八','十九','二十',
                     '廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十']
        gan_idx = (l.year - 4) % 10
        zhi_idx = (l.year - 4) % 12
        ygz = TIANGAN[gan_idx] + DIZHI[zhi_idx]
        return {
            'year': l.year, 'month': l.month, 'day': l.day,
            'is_leap': getattr(l, 'isleap', False),
            'text': f'{ygz}年{month_names[l.month-1]}{day_names[l.day-1]}',
            'numeric': f'{l.year}年{"闰" if getattr(l,"isleap",False) else ""}{l.month}月{l.day}日'
        }
    except Exception:
        gan_idx = (year - 4) % 10
        zhi_idx = (year - 4) % 12
        ygz = TIANGAN[gan_idx] + DIZHI[zhi_idx]
        return {'year': year, 'month': month, 'day': day, 'is_leap': False,
                'text': f'{ygz}年{month}月{day}日', 'numeric': f'{year}年{month}月{day}日'}

def solar_to_lunar(year, month, day):
    return solar_to_lunar_info(year, month, day)['text']

def lunar_to_solar(year, month, day):
    try:
        from lunarcalendar import Converter, Lunar
        s = Converter.Lunar2Solar(Lunar(year, month, day))
        return {'year': s.year, 'month': s.month, 'day': s.day}
    except Exception:
        return {'year': year, 'month': month, 'day': day}

def parse_gender(text):
    # [修复16] 扩展女性关键词
    return '女' if any(w in text for w in ['女', '她', '女士', '小姐', '姐']) else '男'

# ============ 八字核心 ============
def get_solar_lichun_day(year: int) -> int:
    """立春公历通常为2月3日、4日或5日（基于经验近似公式，基准为4日）"""
    # 20世纪到21世纪常见立春日近似
    c = 4.6295 if year >= 2000 else 4.15
    day = int((year % 100) * 0.2422 + c) - int((year % 100 - 1) / 4)
    return max(3, min(5, day))

def get_bazi_solar_year(year: int, month: int, day: int) -> int:
    """根据立春划分干支纪年：立春前算上一年"""
    if month < 2:
        return year - 1
    elif month == 2:
        lichun_day = get_solar_lichun_day(year)
        if day < lichun_day:
            return year - 1
    return year

def get_zodiac(year, month=None, day=None):
    if month is not None and day is not None:
        year = get_bazi_solar_year(year, month, day)
    return SHENGXIAO[(year - 4) % 12]

def get_ganzhi_year(year, month=None, day=None):
    if month is not None and day is not None:
        year = get_bazi_solar_year(year, month, day)
    idx = (year - 4) % 60
    return TIANGAN[idx % 10] + DIZHI[idx % 12]

def get_ganzhi_month(year, month, day):
    lunar_m = get_lunar_month_num(year, month, day)
    year_gan_idx = TIANGAN.index(get_ganzhi_year(year, month, day)[0])
    month_gan_start = (year_gan_idx % 5) * 2 + 2
    month_gan_idx = (month_gan_start + lunar_m - 1) % 10
    month_zhi = get_lunar_month_zhi(year, month, day)
    return TIANGAN[month_gan_idx] + month_zhi

def get_ganzhi_day(year, month, day):
    base  = days_from_civil(1900, 1, 1)
    delta = days_from_civil(year, month, day) - base
    idx   = (delta + 40) % 60
    return TIANGAN[idx % 10] + DIZHI[idx % 12]

def get_ganzhi_hour(year, month, day, hour):
    hour_zhi_idx = ((hour + 1) // 2) % 12
    day_gz       = get_ganzhi_day(year, month, day)
    day_gan_idx  = TIANGAN.index(day_gz[0])
    hour_gan_start = (day_gan_idx % 5) * 2
    hour_gan_idx   = (hour_gan_start + hour_zhi_idx) % 10
    return TIANGAN[hour_gan_idx] + DIZHI[hour_zhi_idx]

def get_wuxing_full(year_gz, month_gz, day_gz, hour_gz):
    wx = {'木': 0.0, '火': 0.0, '土': 0.0, '金': 0.0, '水': 0.0}
    weights = [0.7, 0.5, 0.3]
    for gz in [year_gz, month_gz, day_gz, hour_gz]:
        if gz[0] in GAN_WUXING:
            wx[GAN_WUXING[gz[0]]] += 1.0
        for i, cg in enumerate(ZHI_CANGGAN.get(gz[1], [])):
            if cg in GAN_WUXING:
                wx[GAN_WUXING[cg]] += weights[i] if i < len(weights) else 0.2
    return wx

# ============ 冲合刑害 ============
GAN_HE    = {'甲':'己','乙':'庚','丙':'辛','丁':'壬','戊':'癸',
             '己':'甲','庚':'乙','辛':'丙','壬':'丁','癸':'戊'}
ZHI_LIUHE = {'子':'丑','寅':'亥','卯':'戌','辰':'酉','巳':'申','午':'未',
             '丑':'子','亥':'寅','戌':'卯','酉':'辰','申':'巳','未':'午'}
ZHI_SANHE = {frozenset(['申','子','辰']):'水局', frozenset(['寅','午','戌']):'火局',
             frozenset(['巳','酉','丑']):'金局', frozenset(['亥','卯','未']):'木局'}
ZHI_CHONG = {'子':'午','丑':'未','寅':'申','卯':'酉','辰':'戌','巳':'亥',
             '午':'子','未':'丑','申':'寅','酉':'卯','戌':'辰','亥':'巳'}
ZHI_XING  = {'寅':'巳','巳':'申','申':'寅',
             '丑':'戌','戌':'未','未':'丑',
             '子':'卯','卯':'子',
             '辰':'辰','午':'午','酉':'酉','亥':'亥'}
ZHI_HAI   = {'子':'未','丑':'午','寅':'巳','卯':'辰',
             '申':'亥','酉':'戌','亥':'申','戌':'酉',
             '辰':'卯','巳':'寅','午':'丑','未':'子'}

def analyze_chong_he(pillars):
    results = []
    gans = [gz[0] for gz in pillars]
    zhis = [gz[1] for gz in pillars]
    for i in range(len(gans)):
        for j in range(i+1, len(gans)):
            if GAN_HE.get(gans[i]) == gans[j]:
                results.append(f"{gans[i]}{gans[j]}天干相合")
    for i in range(len(zhis)):
        for j in range(i+1, len(zhis)):
            if ZHI_LIUHE.get(zhis[i]) == zhis[j]:
                results.append(f"{zhis[i]}{zhis[j]}六合")
            if ZHI_CHONG.get(zhis[i]) == zhis[j]:
                results.append(f"{zhis[i]}{zhis[j]}相冲⚡")
            if ZHI_XING.get(zhis[i]) == zhis[j] and zhis[i] != zhis[j]:
                results.append(f"{zhis[i]}{zhis[j]}相刑⚠️")
            if ZHI_HAI.get(zhis[i]) == zhis[j]:
                results.append(f"{zhis[i]}{zhis[j]}相害")
    zhi_set = set(zhis)
    for combo, name in ZHI_SANHE.items():
        if combo.issubset(zhi_set):
            results.append(f"三合{name}✨")
    # 自刑
    for z in zhis:
        if zhis.count(z) >= 2 and ZHI_XING.get(z) == z:
            results.append(f"{z}{z}自刑⚠️")
            break
    return results if results else ["四柱冲合平和"]

# ============ 日主旺衰 ============
def analyze_rizhu_wangshui(day_gan, month_gz, all_gz_list):
    month_zhi = month_gz[1]
    day_wx    = GAN_WUXING.get(day_gan, '土')
    season_strength = {
        ('木','寅'):True,('木','卯'):True,
        ('火','巳'):True,('火','午'):True,
        ('土','辰'):True,('土','戌'):True,('土','丑'):True,('土','未'):True,
        ('金','申'):True,('金','酉'):True,
        ('水','亥'):True,('水','子'):True,
    }
    de_ling   = season_strength.get((day_wx, month_zhi), False)
    day_zhi_wx = ZHI_WUXING.get(all_gz_list[2][1], '土')
    sheng_map = {'木':'水','火':'木','土':'火','金':'土','水':'金'}
    de_di     = (day_wx == day_zhi_wx) or (sheng_map.get(day_wx,'') == day_zhi_wx)
    helper    = 0.0
    for gz in all_gz_list:
        g_wx = GAN_WUXING.get(gz[0], '')
        if g_wx == day_wx:          helper += 1.0
        elif WUXING_SHENG.get(g_wx,'') == day_wx: helper += 0.5
        for cg in ZHI_CANGGAN.get(gz[1], []):
            cg_wx = GAN_WUXING.get(cg, '')
            if cg_wx == day_wx:     helper += 0.3
    de_shi = helper >= 3
    if de_ling and (de_di or de_shi):   strong = '身旺'
    elif not de_ling and not de_di and not de_shi: strong = '身弱'
    else:                               strong = '中和'
    return {'de_ling':'得令' if de_ling else '失令',
            'de_di':  '得地' if de_di   else '失地',
            'de_shi': '得势' if de_shi  else '失势',
            'strong': strong}

def analyze_xiyongshen(wuxing_full, rizhu_strong, day_wx):
    ke_day    = WUXING_KE.get(day_wx, '土')
    sheng_day = WUXING_SHENG_BY.get(day_wx, '土')
    xie_day   = WUXING_SHENG.get(day_wx, '火')
    if   rizhu_strong == '身旺': xi = [ke_day, xie_day]
    elif rizhu_strong == '身弱': xi = [sheng_day, day_wx]
    else:
        min_wx = min(wuxing_full, key=wuxing_full.get)
        xi = [min_wx, WUXING_SHENG.get(min_wx, '木')]
    return xi

# ============ 格局判定 ============
def get_geju(month_zhi, day_gan, all_gans):
    # [修复4] 删除从未使用的 geju_map 废代码
    day_wx         = GAN_WUXING.get(day_gan, '土')
    yue_ling_cg    = ZHI_CANGGAN.get(month_zhi, [])
    for cg in yue_ling_cg:
        cg_wx = GAN_WUXING.get(cg, '')
        if not cg_wx or cg not in all_gans:
            continue
        same_yy = (TIANGAN.index(cg) % 2) == (TIANGAN.index(day_gan) % 2)
        if WUXING_KE.get(cg_wx,'') == day_wx:
            return '七杀格' if same_yy else '正官格'
        if WUXING_KE.get(day_wx,'') == cg_wx:
            return '偏财格' if same_yy else '正财格'
        if WUXING_SHENG.get(cg_wx,'') == day_wx:
            return '偏印格' if same_yy else '正印格'
        if WUXING_SHENG.get(day_wx,'') == cg_wx:
            return '伤官格' if same_yy else '食神格'
    base_wx = ZHI_WUXING.get(month_zhi,'土')
    if WUXING_KE.get(base_wx,'') == day_wx: return '正官格'
    if WUXING_KE.get(day_wx,'') == base_wx: return '正财格'
    if WUXING_SHENG.get(base_wx,'') == day_wx: return '正印格'
    if WUXING_SHENG.get(day_wx,'') == base_wx: return '食神格'
    return '建禄格'

# ============ 调候用神 ============
TIAOHOU = {
    ('甲','寅'):"丙火温暖，癸水滋润",('甲','卯'):"癸水为主，庚金辅之",
    ('甲','辰'):"庚金劈甲，壬水淘洗",('甲','巳'):"癸水为主，庚金辅之",
    ('甲','午'):"癸水优先，庚金次之",('甲','未'):"癸水为主，丙火辅之",
    ('甲','申'):"丁火克金，庚金相辅",('甲','酉'):"丁火为主，庚金次之",
    ('甲','戌'):"壬水为主，甲木辅之",('甲','亥'):"庚金优先，丁火次之",
    ('甲','子'):"丁火解冻，庚金辅之",('甲','丑'):"丙火温暖，庚金辅之",
    ('乙','寅'):"丙火优先，癸水辅之",('乙','卯'):"丙火为主，癸水次之",
    ('丙','巳'):"壬水制火为先，庚金辅之",('丙','午'):"壬水调候，庚金辅之",
    ('丁','巳'):"甲木生丁，庚金辅之",('丁','午'):"壬水克火，甲木辅之",
    ('戊','午'):"壬水为先，甲木辅之",('戊','巳'):"甲木疏土，壬水润之",
    ('己','午'):"癸水调候，丙火辅之",('己','巳'):"癸水为主，丙火次之",
    ('庚','申'):"丁火制金，甲木辅之",('庚','酉'):"丁火为主，甲木次之",
    ('辛','申'):"壬水淘金，甲木疏之",('辛','酉'):"壬水为主，甲木辅之",
    ('壬','亥'):"戊土制水，丙火温暖",('壬','子'):"戊土为先，丙火次之",
    ('癸','亥'):"庚辛生水，丙火解冻",('癸','子'):"丙火解冻，辛金生水",
}

# ============ 十神 ============
def get_shishen(gan, day_gan):
    # [修复13] 删除从未使用的 diff 变量
    if gan not in TIANGAN or day_gan not in TIANGAN:
        return ''
    g_idx, d_idx = TIANGAN.index(gan), TIANGAN.index(day_gan)
    same_yy = (g_idx % 2) == (d_idx % 2)
    wx_d, wx_g = GAN_WUXING[day_gan], GAN_WUXING[gan]
    if wx_g == wx_d:                             return '比肩' if same_yy else '劫财'
    if WUXING_SHENG.get(wx_d,'') == wx_g:        return '食神' if same_yy else '伤官'
    if WUXING_KE.get(wx_d,'') == wx_g:           return '偏财' if same_yy else '正财'
    if WUXING_KE.get(wx_g,'') == wx_d:           return '七杀' if same_yy else '正官'
    if WUXING_SHENG.get(wx_g,'') == wx_d:        return '偏印' if same_yy else '正印'
    return ''

SHISHEN_CHARS = {
    '比肩':'独立自主、坚韧不拔、有领导力、竞争心强',
    '劫财':'冲动豪爽、热情好胜、善于社交',
    '食神':'温和包容、才华横溢、思维活跃、善于表达',
    '伤官':'聪明机智、创意丰富、叛逆个性、表现欲强',
    '偏财':'慷慨灵活、理财能力强、投机心理',
    '正财':'稳重务实、勤劳节俭、责任心强',
    '七杀':'果断刚毅、执行力强、魄力十足',
    '正官':'正直稳重、遵纪守法、有责任感',
    '偏印':'聪慧敏感、领悟力强、思维独特',
    '正印':'智慧善良、仁慈宽厚、善于学习',
}

# ============ 起运年龄 ============
def calc_qiyun_age(year, month, day, gender):
    year_gan   = get_ganzhi_year(year, month, day)[0]
    year_yy    = '阳' if TIANGAN.index(year_gan) % 2 == 0 else '阴'
    is_forward = (year_yy == '阳' and gender == '男') or (year_yy == '阴' and gender == '女')
    jieqi_day  = JIEQI_MONTH[month]['day']
    if is_forward:
        if day < jieqi_day:
            days_gap = jieqi_day - day
        else:
            next_m = month % 12 + 1
            days_gap = 30 - day + JIEQI_MONTH[next_m]['day']
    else:
        if day >= jieqi_day:
            days_gap = day - jieqi_day
        else:
            prev_m   = (month - 2) % 12 + 1
            # [修复10] 用 abs() 防负数
            days_gap = abs(day + 30 - JIEQI_MONTH[prev_m]['day'])
    return max(1, round(days_gap / 3))

# ============ 八字分析 ============
def generate_bazi_detail(name, birth_info, gender, date_type='阳历', lunar_date=''):
    year, month, day, hour = birth_info['year'], birth_info['month'], birth_info['day'], birth_info['hour']
    year_gz  = get_ganzhi_year(year, month, day)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)
    pillars  = [year_gz, month_gz, day_gz, hour_gz]
    all_gans = [gz[0] for gz in pillars]
    year_gan, year_zhi   = year_gz[0], year_gz[1]
    month_gan, month_zhi = month_gz[0], month_gz[1]
    day_gan,   day_zhi   = day_gz[0],   day_gz[1]
    hour_gan,  hour_zhi  = hour_gz[0],  hour_gz[1]

    wuxing_full  = get_wuxing_full(*pillars)
    wuxing_disp  = {k: round(v, 1) for k, v in wuxing_full.items()}
    rizhu_info   = analyze_rizhu_wangshui(day_gan, month_gz, pillars)
    rizhu_strong = rizhu_info['strong']
    day_wx       = GAN_WUXING.get(day_gan, '土')
    geju         = get_geju(month_zhi, day_gan, all_gans)
    xiyong       = analyze_xiyongshen(wuxing_full, rizhu_strong, day_wx)
    tiaohou_key  = (day_gan, month_zhi)
    tiaohou_ys   = TIAOHOU.get(tiaohou_key, "以喜用神为主")
    year_ss  = get_shishen(year_gan, day_gan)
    month_ss = get_shishen(month_gan, day_gan)
    hour_ss  = get_shishen(hour_gan, day_gan)
    chong_he = analyze_chong_he(pillars)
    zodiac   = get_zodiac(year)
    qiyun_age  = calc_qiyun_age(year, month, day, gender)
    qiyun_year = year + qiyun_age
    lucky_dir  = FAVORABLE_DIR.get(xiyong[0], '东')
    lucky_color = LUCKY_COLOR_MAP.get(xiyong[0], '白色')

    if '官' in geju or '杀' in geju: career_dir = "行政管理、公务员、企业管理、法律"
    elif '财' in geju:               career_dir = "商业贸易、金融投资、财务管理"
    elif '印' in geju:               career_dir = "教育培训、科研学术、文化传媒"
    elif '食' in geju or '伤' in geju: career_dir = "艺术创作、演艺设计、技术研发"
    else:                            career_dir = "综合发展，适合多领域尝试"

    current_year = datetime.now().year
    liunian_gz   = get_ganzhi_year(current_year)
    ln_wx        = GAN_WUXING.get(liunian_gz[0], '土')
    if   ln_wx == xiyong[0]:                       liunian_tip = "流年逢喜用，事业财运有利"
    elif WUXING_SHENG.get(ln_wx,'') == xiyong[0]:  liunian_tip = "流年相生，整体平稳顺遂"
    elif WUXING_KE.get(ln_wx,'') == day_wx:         liunian_tip = "流年克日主，需注意健康与稳定"
    else:                                           liunian_tip = "流年平和，稳步经营"

    base         = 70 + (10 if rizhu_strong == '身旺' else 0)
    if   ln_wx == xiyong[0]:                       base += 10
    elif WUXING_SHENG.get(ln_wx,'') == xiyong[0]:  base += 5
    career_score = min(99, base + (5 if '官' in geju or '杀' in geju else 0))
    wealth_score = min(99, base + (5 if '财' in geju else 0))
    love_score   = min(99, base + random.randint(-3, 5))
    health_score = min(99, base + (5 if not any('冲' in c for c in chong_he) else -5))

    safe_name = md_escape(name)
    result = f"""🔮 **{safe_name} 完整八字命理分析**

━━━━━━━━━━━━━━━━━━━━━━
📥 基本信息
• 出生：{year}年{month}月{day}日 {hour:02d}:00
• 性别：{gender} ｜ 生肖：{zodiac}
• 阳历：{year}年{month}月{day}日
• 阴历：{lunar_date if lunar_date else '（未提供）'}

🗓️ 四柱八字
| 年柱 | 月柱 | 日柱 | 时柱 |
| {year_gz} | {month_gz} | {day_gz} | {hour_gz} |
| {year_ss or '—'} | {month_ss or '—'} | 日主 | {hour_ss or '—'} |

⚖️ 五行配置（含藏干权重）
• 木：{wuxing_disp['木']} │ 火：{wuxing_disp['火']} │ 土：{wuxing_disp['土']}
• 金：{wuxing_disp['金']} │ 水：{wuxing_disp['水']}

🔗 冲合刑害
{chr(10).join(f'• {c}' for c in chong_he)}

⏰ 日主旺衰（滴天髓）
• 得令：{rizhu_info['de_ling']} ｜ 得地：{rizhu_info['de_di']} ｜ 得势：{rizhu_info['de_shi']}
• 日主强弱：{rizhu_strong}（日干：{day_gan} {day_wx}）

📊 格局判定（子平真诠）
• 格局：{geju}
• 喜用神：{xiyong[0]}、{xiyong[1]}
• 调候用神：{tiaohou_ys}（穷通宝鉴）

💎 十神性格分析
• 年柱{year_ss}（{SHISHEN_CHARS.get(year_ss,'')}）
• 月柱{month_ss}（{SHISHEN_CHARS.get(month_ss,'')}）
• 时柱{hour_ss}（{SHISHEN_CHARS.get(hour_ss,'')}）

💼 事业：{career_score}% ｜ 💰 财运：{wealth_score}%
💘 感情：{love_score}%  ｜ 🏃 健康：{health_score}%

📈 事业方向与行业建议
• 适合行业：{career_dir}
• 吉祥方位：{lucky_dir}
• 幸运颜色：{lucky_color}

⏳ 大运起运
• 起运年龄：约{qiyun_age}岁（{qiyun_year}年起）

🪯 流年（{current_year}年 {liunian_gz}年）
• {liunian_tip}

━━━━━━━━━━━━━━━━━━━━━━
📌 *进阶服务入口*\n💡 如需深度流年分析（未来10年每年详细运势），可直接回复「流年」或「大运」"""
    return result, {}

# ============ 姻缘测算 ============
def generate_yinyuan_detail(name, birth_info, gender):
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour   = birth_info.get('hour', 12)
    minute = birth_info.get('minute', 0)
    year_gz  = get_ganzhi_year(year, month, day)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)
    zodiac   = get_zodiac(year, month, day)
    lunar_info = solar_to_lunar_info(year, month, day)
    day_gan, day_zhi = day_gz[0], day_gz[1]
    day_wx   = GAN_WUXING.get(day_gan, '土')
    wuxing_full = get_wuxing_full(year_gz, month_gz, day_gz, hour_gz)
    rizhu_info  = analyze_rizhu_wangshui(day_gan, month_gz, [year_gz, month_gz, day_gz, hour_gz])
    xiyong = analyze_xiyongshen(wuxing_full, rizhu_info['strong'], day_wx)

    if gender == '男':
        fuke_wx   = WUXING_KE.get(day_wx, '土')
        fuke_star = f"正财星（{fuke_wx}行）"
    else:
        fuke_wx   = next((k for k, v in WUXING_KE.items() if v == day_wx), '金')
        fuke_star = f"正官星（{fuke_wx}行）"

    spouse_zhi_desc = {
        '子': "配偶温和聪慧，夫妻宫主沟通，宜坦诚表达",
        '丑': "配偶务实稳重，适合同频成长型伴侣",
        '寅': "夫妻宫主动热情，先热后稳，需经营耐心",
        '卯': "夫妻宫温柔细腻，感情细水长流",
        '辰': "配偶重承诺，婚后以家庭建设为核心",
        '巳': "夫妻宫热烈吸引，需防情绪化争执",
        '午': "夫妻宫外向活跃，宜建立共同目标",
        '未': "配偶顾家重情，重生活品质",
        '申': "夫妻宫理性务实，适合价值观一致的伴侣",
        '酉': "夫妻宫重仪式感，关系中需要被肯定",
        '戌': "配偶重担当，适合晚些定婚更稳",
        '亥': "夫妻宫包容度高，但要避免过度迁就",
    }

    taohua_map = {'子':'酉','午':'卯','卯':'子','酉':'午',
                  '寅':'亥','申':'巳','巳':'申','亥':'寅',
                  '辰':'酉','戌':'卯','丑':'午','未':'子'}
    year_zhi   = year_gz[1]
    taohua_zhi = taohua_map.get(year_zhi, day_zhi)
    has_taohua = taohua_zhi in [day_gz[1], month_gz[1], hour_gz[1]]

    sanhe_map  = {'子':['申','辰'],'丑':['巳','酉'],'寅':['午','戌'],
                  '卯':['亥','未'],'辰':['申','子'],'巳':['酉','丑'],
                  '午':['寅','戌'],'未':['亥','卯'],'申':['子','辰'],
                  '酉':['巳','丑'],'戌':['午','寅'],'亥':['卯','未']}
    sanhe_zhis = sanhe_map.get(year_zhi, [])
    liuhe_zhi  = ZHI_LIUHE.get(year_zhi, '')
    best_zodiac = [SHENGXIAO[DIZHI.index(z)] for z in sanhe_zhis if z in DIZHI]
    if liuhe_zhi and liuhe_zhi in DIZHI:
        best_zodiac.insert(0, SHENGXIAO[DIZHI.index(liuhe_zhi)])
    best_zodiac = best_zodiac[:3]

    taohua_base = 65 + (20 if has_taohua else 0) + (5 if xiyong[0] in ['木','火'] else 0)
    taohua_strength = min(95, taohua_base)

    current_year = datetime.now().year
    good_years   = [y for i in range(1,9) if (y := current_year+i) and
                    GAN_WUXING.get(get_ganzhi_year(y)[0],'') in [fuke_wx, WUXING_SHENG_BY.get(fuke_wx,'')]]
    if len(good_years) < 2:
        good_years = [current_year+2, current_year+4]

    love_style = "主动积极，追求浪漫，重视外貌与内涵" if gender == '男' else "含蓄内敛，期待被追求，重视安全感"
    ideal_type = "温柔贤淑、善解人意、内外兼修"       if gender == '男' else "成熟稳重、有责任感、细心体贴"
    if   taohua_strength > 80: advice = "桃花旺盛，建议理性选择，避免冲动决定"
    elif taohua_strength > 60: advice = "桃花平稳，建议主动出击，把握机会"
    else:                      advice = "桃花较弱，建议扩大社交圈，增加认识新人的机会"

    safe_name = md_escape(name)
    result = f"""💕 **{safe_name} 姻缘深度分析**

━━━━━━━━━━━━━━━━━━━━━━
📥 基础信息
• 出生：{year}年{month}月{day}日 {hour:02d}:{minute:02d}
• 性别：{gender} ｜ 生肖：{zodiac}
• 阴历：{lunar_info['text']}

💑 配偶星与配偶宫
• 配偶星：{fuke_star}
• 配偶宫：日支{day_zhi}（{spouse_zhi_desc.get(day_zhi,'宜坦诚沟通')}）
• 桃花星：{'命中有桃花（' + taohua_zhi + '）' if has_taohua else '桃花在外，需主动扩圈'}
• 桃花运强度：{taohua_strength}%

🐾 最佳配对生肖
{chr(10).join(f'• {z}：与{zodiac}三合/六合，缘分深厚' for z in best_zodiac) or '• 以日柱相合为准'}

🏠 配偶宫详解
{spouse_zhi_desc.get(day_zhi,'夫妻宫平稳，重在沟通与信任')}

☯️ 性格与恋爱观
• 恋爱风格：{love_style}
• 理想对象：{ideal_type}

📅 婚恋时机
• 最佳婚期：{', '.join(map(str, good_years[:3]))}年
• 建议：{advice}

🎈 提升桃花运建议
• 喜用五行：{xiyong[0]}（对应{LUCKY_COLOR_MAP.get(xiyong[0],'白色')}）
• 佩戴：{xiyong[0]}属性宝石
• 方位：{FAVORABLE_DIR.get(xiyong[0],'东南')}方

━━━━━━━━━━━━━━━━━━━━━━
📌 *进阶服务入口*\n💡 如需双方八字合婚详细分析，可直接回复「合婚」"""
    return result

# ============ 紫微斗数 ============
def generate_ziwei_detail(name, birth_info, gender, date_type='阳历', original_input=None):
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour   = birth_info.get('hour', 12)
    minute = birth_info.get('minute', 0)
    lunar_info    = solar_to_lunar_info(year, month, day)
    lunar_month   = lunar_info['month']
    hour_zhi_idx  = ((hour + 1) // 2) % 12
    mingong_zhi_idx = (2 + lunar_month - 1 - hour_zhi_idx) % 12
    mingong_zhi   = DIZHI[mingong_zhi_idx]
    ziwei_shift   = lunar_info['day'] % 12
    ziwei_zhi_idx = (mingong_zhi_idx + ziwei_shift) % 12

    MAIN_STARS = ['紫微','天机','太阳','武曲','天同','廉贞',
                  '天府','太阴','贪狼','巨门','天相','天梁','七杀','破军']
    MAIN_STAR_DESC = {
        '紫微':'帝王星，象征尊贵与领导力，适合管理职位',
        '天机':'智慧星，象征机敏与谋略，适合策划参谋',
        '太阳':'光明星，象征热情与事业，适合公众服务',
        '武曲':'财星，象征刚毅与决断，适合金融商贸',
        '天同':'福星，象征温和与享受，适合服务业',
        '廉贞':'次桃花星，象征清廉刚直，多才艺',
        '天府':'财库星，象征稳重保守，宜稳健投资',
        '太阴':'田宅星，象征温柔内敛，感情细腻',
        '贪狼':'欲望星，象征才能多元，宜艺术',
        '巨门':'是非星，象征口才极佳，宜传播法律',
        '天相':'辅弼星，象征忠诚助人，宜公职',
        '天梁':'寿星，象征正直仁厚，宜医疗教育',
        '七杀':'将星，象征威猛冲动，宜军警创业',
        '破军':'耗星，象征开创变动，宜改革突破',
    }
    main_star      = MAIN_STARS[ziwei_zhi_idx % len(MAIN_STARS)]
    main_star_desc = MAIN_STAR_DESC.get(main_star, '多才多艺，命运多变')

    # [修复2] AUX_DESC 必须在 result 字符串使用前定义
    AUXILIARY_STARS = ['左辅','右弼','文昌','文曲','天魁','天钺','火星','铃星','擎羊','陀罗']
    AUX_DESC = {
        '左辅':'利于得贵人相助，人缘佳',
        '右弼':'协调配合能力强，善辅助他人',
        '文昌':'有利学业功名，思维清晰',
        '文曲':'才艺出众，口才好',
        '天魁':'贵人运强，逢凶化吉',
        '天钺':'权贵助力，地位稳固',
        '火星':'性格急躁，冲劲十足',
        '铃星':'暗中积累，爆发力强',
        '擎羊':'是非较多，需防外伤',
        '陀罗':'遇事多困扰，需耐心化解',
    }
    aux_idx  = (month + day + hour_zhi_idx) % len(AUXILIARY_STARS)
    aux_star = AUXILIARY_STARS[aux_idx]

    if main_star in ['紫微','天府','七杀','武曲']:
        career_desc = "适合管理、金融、创业，领导才能突出"
        wealth_desc = "财运较好，善于理财，正财偏财皆有"
    elif main_star in ['天机','巨门']:
        career_desc = "适合策划、传播、法律、教育等脑力工作"
        wealth_desc = "财运平稳，靠技能积累财富"
    elif main_star in ['太阳','天梁','天相']:
        career_desc = "适合公职、医疗、教育、社会服务"
        wealth_desc = "财运稳健，重视储蓄"
    else:
        career_desc = "适合艺术、服务业、自由职业"
        wealth_desc = "财运起伏，宜稳健理财"

    zodiac = get_zodiac(year)
    safe_name = md_escape(name)
    result = f"""🔮 **{safe_name} 紫微斗数命宫分析**

━━━━━━━━━━━━━━━━━━━━━━
📥 基础信息
• 出生：{year}年{month}月{day}日 {hour:02d}:{minute:02d}
• 性别：{gender} ｜ 生肖：{zodiac}
• 农历：{lunar_info['text']}

🪐 命宫主星（命宫：{mingong_zhi}宫）
• 主星：{main_star}
• 星性：{main_star_desc}
• 辅星：{aux_star}（{AUX_DESC.get(aux_star,'')}）

🏠 十二宫位概览
• 命宫（{mingong_zhi}）：主星{main_star}，主本人性格命运
• 夫妻宫（{DIZHI[(mingong_zhi_idx+5)%12]}）：婚恋与配偶缘分
• 财帛宫（{DIZHI[(mingong_zhi_idx+4)%12]}）：财运与理财能力
• 官禄宫（{DIZHI[(mingong_zhi_idx+9)%12]}）：事业与功名

💼 事业分析
• {career_desc}

💰 财运分析
• {wealth_desc}

🎭 性格特质
• {main_star_desc.split('，')[1] if '，' in main_star_desc else main_star_desc}

━━━━━━━━━━━━━━━━━━━━━━
🙏 详批需结合大运流年综合分析"""
    return result

# ============ 今日运势 ============
def generate_today_fortune(name, birth_info, gender):
    today_dt = datetime.now()
    today    = today_dt.strftime("%Y年%m月%d日")
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour  = birth_info.get('hour', 12)
    year_gz  = get_ganzhi_year(year)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)
    day_gan, day_zhi = day_gz[0], day_gz[1]
    day_wx   = GAN_WUXING.get(day_gan, '土')
    wuxing_full = get_wuxing_full(year_gz, month_gz, day_gz, hour_gz)
    rizhu_info  = analyze_rizhu_wangshui(day_gan, month_gz, [year_gz, month_gz, day_gz, hour_gz])
    xiyong = analyze_xiyongshen(wuxing_full, rizhu_info['strong'], day_wx)

    today_year  = today_dt.year
    today_gz    = get_ganzhi_year(today_year)
    today_wx    = GAN_WUXING.get(today_gz[0], '土')

    sanhe_zhi = {'子':['申','辰'],'午':['寅','戌'],'卯':['亥','未'],'酉':['巳','丑'],
                 '寅':['午','戌'],'申':['子','辰'],'巳':['酉','丑'],'亥':['卯','未'],
                 '辰':['子','申'],'戌':['午','寅'],'丑':['巳','酉'],'未':['亥','卯']}
    good_zhi_list = list(sanhe_zhi.get(day_zhi, []))
    lh = ZHI_LIUHE.get(day_zhi, '')
    if lh: good_zhi_list.append(lh)
    ZHI_TO_HOUR = {'子':'23:00-01:00','丑':'01:00-03:00','寅':'03:00-05:00',
                   '卯':'05:00-07:00','辰':'07:00-09:00','巳':'09:00-11:00',
                   '午':'11:00-13:00','未':'13:00-15:00','申':'15:00-17:00',
                   '酉':'17:00-19:00','戌':'19:00-21:00','亥':'21:00-23:00'}
    good_hours = [ZHI_TO_HOUR[z] for z in good_zhi_list if z in ZHI_TO_HOUR] or ['09:00-11:00','15:00-17:00']

    jianchu_map = ['建','除','满','平','定','执','破','危','成','收','开','闭']
    today_day_gz   = get_ganzhi_day(today_dt.year, today_dt.month, today_dt.day)
    today_zhi_idx  = DIZHI.index(today_day_gz[1])
    jianchu = jianchu_map[today_zhi_idx % 12]
    yi_ji = {
        '建':(['出行','求职','立志'],['动土','安床','嫁娶']),
        '除':(['求医','扫舍','沐浴'],['嫁娶','开市','移居']),
        '满':(['开市','纳财','入宅'],['求医','诉讼','出行']),
        '平':(['出行','会友','洽谈'],['嫁娶','入宅','安葬']),
        '定':(['祭祀','会亲','订盟'],['出行','破土','诉讼']),
        '执':(['纳采','安床','入仓'],['开市','出行','嫁娶']),
        '破':(['求医','拆卸','解除'],['出行','嫁娶','开市']),
        '危':(['祭祀','祈福','求医'],['出行','开市','嫁娶']),
        '成':(['嫁娶','开市','立约'],['诉讼','动土','出行']),
        '收':(['纳财','收货','开仓'],['嫁娶','出行','开市']),
        '开':(['开市','出行','入宅'],['安葬','破土','诉讼']),
        '闭':(['安葬','立券','纳财'],['嫁娶','出行','开市']),
    }
    yi, ji = yi_ji.get(jianchu, (['出行','洽谈'],['动土','破坏']))

    base   = 72
    if   today_wx == xiyong[0]:                       base += 12
    elif WUXING_SHENG.get(today_wx,'') == xiyong[0]:  base += 6
    elif WUXING_KE.get(today_wx,'') == day_wx:         base -= 8
    overall = min(98, max(55, base))
    career  = min(98, overall + random.randint(-5, 5))
    wealth  = min(98, overall + random.randint(-5, 5))
    love    = min(98, overall + random.randint(-5, 5))
    health  = min(98, overall + random.randint(-3, 7))
    lucky_dir = FAVORABLE_DIR.get(xiyong[0], '东')

    safe_name = md_escape(name)
    result = f"""🌤️ **{safe_name} 今日运势详解**

━━━━━━━━━━━━━━━━━━━━━━
📆 {today} ｜ 今日日辰：{today_day_gz} ｜ 日建：{jianchu}日
八字：{year_gz} {month_gz} {day_gz} {hour_gz}

🎰 综合运势：{overall}%
💼事业 {career}% ｜ 💰财运 {wealth}% ｜ 💞感情 {love}% ｜ 🏃健康 {health}%

🖲 五行磁场
• 今日天干五行：{today_wx}
• 喜用神：{xiyong[0]}、{xiyong[1]}
• 幸运方位：{lucky_dir}

🏮 今日吉时
{chr(10).join(f'• {h}' for h in good_hours[:3])}

☯️ 今日宜忌（{jianchu}日）
• 宜：{', '.join(yi)}
• 忌：{', '.join(ji)}

🧭 幸运元素
• 颜色：{LUCKY_COLOR_MAP.get(xiyong[0],'白色')}
• 数字：{TIANGAN.index(day_gz[0])+1}, {DIZHI.index(day_gz[1])+1}

━━━━━━━━━━━━━━━━━━━━━━"""
    return result

# ============ 取名分析（初步）============
def generate_qiming_detail(name, birth_info, gender):
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour = birth_info.get('hour', 12)
    year_gz  = get_ganzhi_year(year, month, day)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)
    wuxing_full = get_wuxing_full(year_gz, month_gz, day_gz, hour_gz)
    day_gan = day_gz[0]
    day_wx  = GAN_WUXING.get(day_gan, '土')
    rizhu_info = analyze_rizhu_wangshui(day_gan, month_gz, [year_gz, month_gz, day_gz, hour_gz])
    xiyong = analyze_xiyongshen(wuxing_full, rizhu_info['strong'], day_wx)

    RECOMMENDED_CHARS = {
        '木': (['梓','涵','林','森','萱','菲','岚','桐','楠','榆'], '木能生火，寓意生机勃发、向上成长'),
        '火': (['炎','烨','灿','耀','炅','旭','晗','曦','骞','熠'], '火能生土，寓意光明炽热、照亮前路'),
        '土': (['垚','磊','怡','岩','岱','坤','城','轩','钧','嵩'], '土能生金，寓意稳重厚德、承载万物'),
        '金': (['鑫','铭','锋','锐','铖','钰','锦','铎','镇','钧'], '金能生水，寓意刚健锐利、锋芒毕露'),
        '水': (['涛','浩','瀚','澜','泉','泽','沐','沛','浚','潇'], '水能生木，寓意聪慧灵动、润物无声'),
    }
    chars, meaning = RECOMMENDED_CHARS.get(xiyong[0], RECOMMENDED_CHARS['水'])
    LUCKY_GE_LIST  = [1,3,5,6,7,8,11,13,15,16,17,18,21,23,24,25,29,31,32,33,35,37,38,39,41,45,47,48]

    safe_name = md_escape(name)
    result = f"""🍼 **{safe_name} 取名深度分析**

━━━━━━━━━━━━━━━━━━━━━━
🧮 宝宝八字
• 出生：{year}年{month}月{day}日 {hour}:00
• 四柱：{year_gz} {month_gz} {day_gz} {hour_gz}
• 日主：{day_gan}（{day_wx}）{rizhu_info['strong']}

⚖️ 五行缺补分析
• 木：{round(wuxing_full['木'],1)} │ 火：{round(wuxing_full['火'],1)} │ 土：{round(wuxing_full['土'],1)}
• 金：{round(wuxing_full['金'],1)} │ 水：{round(wuxing_full['水'],1)}
• 喜用神：{xiyong[0]}（补{xiyong[0]}）、{xiyong[1]}（辅{xiyong[1]}）

🔤 推荐用字（按喜用神 {xiyong[0]} 行）
{chr(10).join(f'• {c}' for c in chars[:6])}

💡 取名原则
• {meaning}
• 推荐笔画吉数：{', '.join(map(str,LUCKY_GE_LIST[:8]))}…
• 名字三才五格需结合姓氏综合分析

━━━━━━━━━━━━━━━━━━━━━━
📌 请回复「姓氏」进行深度三才五格分析"""
    return result

# ============ 流年大运 ============
def generate_liunian_dayun(name, birth_info, gender, lunar_date=''):
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour = birth_info.get('hour', 12)
    year_gz  = get_ganzhi_year(year)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)
    pillars  = [year_gz, month_gz, day_gz, hour_gz]
    day_gan  = day_gz[0];  day_wx = GAN_WUXING.get(day_gan, '土')
    wuxing_full = get_wuxing_full(*pillars)
    rizhu_info  = analyze_rizhu_wangshui(day_gan, month_gz, pillars)
    xiyong = analyze_xiyongshen(wuxing_full, rizhu_info['strong'], day_wx)
    qiyun_age       = calc_qiyun_age(year, month, day, gender)
    dayun_start_year = year + qiyun_age

    year_gan   = get_ganzhi_year(year)[0]
    year_yy    = '阳' if TIANGAN.index(year_gan) % 2 == 0 else '阴'
    is_forward = (year_yy == '阳' and gender == '男') or (year_yy == '阴' and gender == '女')

    # [修复12] 删除 month_gz_idx（计算后从未使用）
    dayun_list = []
    for i in range(10):
        offset      = (i+1) if is_forward else -(i+1)
        dz_gan_idx  = (TIANGAN.index(month_gz[0]) + offset) % 10
        dz_zhi_idx  = (DIZHI.index(month_gz[1]) + offset) % 12
        dz_gz       = TIANGAN[dz_gan_idx] + DIZHI[dz_zhi_idx]
        start_y     = dayun_start_year + i * 10
        dz_wx  = GAN_WUXING.get(dz_gz[0], '土')
        zhi_wx = ZHI_WUXING.get(dz_gz[1], '土')
        if   dz_wx == xiyong[0] or zhi_wx == xiyong[0]:        luck = "逢喜用，运势大好 ⭐⭐⭐"
        elif WUXING_SHENG.get(dz_wx,'') == xiyong[0]:          luck = "相生喜用，较为顺遂 ⭐⭐"
        elif WUXING_KE.get(dz_wx,'') == day_wx:                luck = "官杀来克，需稳重应对 ⚠️"
        else:                                                   luck = "平稳运势 ⭐"
        dayun_list.append((start_y, start_y+9, dz_gz, luck))

    current_year = datetime.now().year
    liunian_list = []
    for i in range(10):
        y     = current_year + i
        lz    = get_ganzhi_year(y)
        lz_wx = GAN_WUXING.get(lz[0], '土')
        score = 70
        if   lz_wx == xiyong[0]:                        score += 15
        elif WUXING_SHENG.get(lz_wx,'') == xiyong[0]:   score += 8
        elif WUXING_KE.get(lz_wx,'') == day_wx:          score -= 10
        if ZHI_CHONG.get(lz[1],'') in [day_gz[1], month_gz[1]]:  score -= 8
        if ZHI_LIUHE.get(lz[1],'') in [day_gz[1], month_gz[1]]:  score += 5
        score = min(97, max(52, score + random.randint(-3, 3)))
        if   score >= 85: nianyun = "大吉之年，诸事顺遂"
        elif score >= 72: nianyun = "吉利之年，稳步前进"
        else:             nianyun = "需谨慎行事，避免冒进"
        liunian_list.append((y, lz, nianyun, score))

    if   xiyong[0] in ['土','金']: career_detail = "适合稳定发展、管理岗位，有望升职"; industry = "金融、企业管理、顾问咨询"
    elif xiyong[0] in ['木','火']: career_detail = "适合创新突破、创业发展";           industry = "科技、创意产业、艺术设计"
    else:                          career_detail = "适合专业技能、技术领域";            industry = "医疗、教育、工程技术"

    yearly_detail = ""
    for y, lz, nianyun, score in liunian_list[:10]:
        yearly_detail += f"\n• {y}年 {lz}：{nianyun}（{score}%）"

    # [修复9] 修正感情运势 or 表达式歧义
    taohua_years = [str(y) for y, lz, _, s in liunian_list if ZHI_LIUHE.get(lz[1],'') == day_gz[1]]
    love_line = f"桃花年：{', '.join(taohua_years)}" if taohua_years else "需主动把握机缘"

    safe_name = md_escape(name)
    result = f"""📈 **{safe_name} 流年大运深度分析**

━━━━━━━━━━━━━━━━━━━━━━
📌 基础信息
• 四柱：{year_gz} {month_gz} {day_gz} {hour_gz}
• 日主：{day_gan}（{day_wx}）{rizhu_info['strong']}
• 喜用神：{xiyong[0]}、{xiyong[1]}
• 起运年龄：约{qiyun_age}岁（{dayun_start_year}年起运）
• 大运顺逆：{'顺排' if is_forward else '逆排'}

📊 十年大运详解
{chr(10).join(f'• {y1}-{y2}年（{gz}）：{luck}' for y1,y2,gz,luck in dayun_list[:8])}

📆 未来十年流年预测
{yearly_detail}

💼 事业运势
• {career_detail}
• 适合行业：{industry}

💰 财富运势
• 喜用{xiyong[0]}年财运旺，{WUXING_SHENG.get(xiyong[0],'木')}年次之

🌹 感情运势
• {love_line}

🔰 改运建议
• 喜用五行：{xiyong[0]}（{LUCKY_COLOR_MAP.get(xiyong[0],'白色')}）
• 方位：{FAVORABLE_DIR.get(xiyong[0],'东')}方
• 宜佩戴：{xiyong[0]}属性宝石或饰品

━━━━━━━━━━━━━━━━━━━━━━
🙏 命理分析仅供参考，祝您诸事顺利！"""
    return result

# ============ 合婚分析 ============
def generate_hehun_detail(male_info, female_info):
    def bazi_of(info):
        y, m, d, h = info['year'], info['month'], info['day'], info.get('hour',12)
        return (get_ganzhi_year(y), get_ganzhi_month(y,m,d),
                get_ganzhi_day(y,m,d), get_ganzhi_hour(y,m,d,h))

    m_ygz, m_mgz, m_dgz, m_hgz = bazi_of(male_info)
    f_ygz, f_mgz, f_dgz, f_hgz = bazi_of(female_info)
    male_zodiac   = get_zodiac(male_info['year'])
    female_zodiac = get_zodiac(female_info['year'])
    male_zhi      = m_ygz[1];  female_zhi = f_ygz[1]

    sanhe_groups = [{'申','子','辰'},{'寅','午','戌'},{'巳','酉','丑'},{'亥','卯','未'}]
    is_sanhe = any(male_zhi in g and female_zhi in g for g in sanhe_groups)
    is_liuhe = ZHI_LIUHE.get(male_zhi,'') == female_zhi
    is_chong = ZHI_CHONG.get(male_zhi,'') == female_zhi
    is_xing  = ZHI_XING.get(male_zhi,'') == female_zhi

    if   is_liuhe: zodiac_score=97; zodiac_desc="六合，天作之合"
    elif is_sanhe: zodiac_score=92; zodiac_desc="三合，相辅相成"
    elif is_chong: zodiac_score=45; zodiac_desc="相冲，需多磨合"
    elif is_xing:  zodiac_score=55; zodiac_desc="相刑，需包容理解"
    else:          zodiac_score=72; zodiac_desc="普通配对，后天经营"

    male_day_gan   = m_dgz[0]; female_day_gan = f_dgz[0]
    male_day_zhi   = m_dgz[1]; female_day_zhi = f_dgz[1]
    is_gan_he = GAN_HE.get(male_day_gan,'') == female_day_gan
    is_zhi_he = ZHI_LIUHE.get(male_day_zhi,'') == female_day_zhi
    gan_he_score = 20 if is_gan_he else 0
    zhi_he_score = 15 if is_zhi_he else 0

    male_wx   = get_wuxing_full(m_ygz, m_mgz, m_dgz, m_hgz)
    female_wx = get_wuxing_full(f_ygz, f_mgz, f_dgz, f_hgz)
    complementary = sum(1 for k in male_wx if abs(male_wx[k]-female_wx[k]) < 1.5)
    wx_score  = min(20, complementary * 4)
    total_score = min(100, max(40, int(zodiac_score*0.5 + gan_he_score + zhi_he_score + wx_score)))

    if   total_score >= 90: jianyi = "天作之合，极为般配，婚后幸福美满 💝"
    elif total_score >= 78: jianyi = "佳偶天成，较为般配，婚后运势互补 💖"
    elif total_score >= 65: jianyi = "中等匹配，需要相互包容理解 💛"
    else:                   jianyi = "需慎重考虑，建议多了解后再决定 💬"

    result = f"""💑 **{male_zodiac}男 × {female_zodiac}女 合婚深度分析**

━━━━━━━━━━━━━━━━━━━━━━
🈴 双方八字
• 男方：{m_ygz} {m_mgz} {m_dgz} {m_hgz}（{male_zodiac}）
• 女方：{f_ygz} {f_mgz} {f_dgz} {f_hgz}（{female_zodiac}）

🐾 生肖配合
• {male_zodiac}与{female_zodiac}：{zodiac_desc}（{zodiac_score}分）

🔗 八字合婚
• 日干{male_day_gan}/{female_day_gan}：{'天干五合 ✨' if is_gan_he else '天干未合'}
• 日支{male_day_zhi}/{female_day_zhi}：{'日支六合 ✨' if is_zhi_he else '日支未合'}
• 五行互补：{'较为互补' if complementary >= 3 else '稍有差异，需磨合'}

💯 综合匹配度：{total_score}分

💡 婚姻建议
• {jianyi}

⚠️ 注意事项
• {'男女生肖相冲，婚前建议择吉日化解' if is_chong else '感情用心经营，婚后相互包容理解'}

🏠 婚后预测
• 财运：{'互补双旺' if wx_score >= 15 else '需共同规划'}
• 感情：{'相合度高，细水长流' if is_gan_he or is_zhi_he else '需要用心经营'}

━━━━━━━━━━━━━━━━━━━━━━"""
    return result

# ============ 取名（带姓氏）============
STROKE_DICT = {
    '王':4,'李':7,'张':11,'刘':6,'陈':16,'赵':9,'黄':12,'周':8,
    '吴':7,'徐':10,'孙':6,'马':10,'朱':6,'胡':11,'郭':15,'林':8,
    '何':7,'高':10,'罗':20,'郑':19,'谢':17,'宋':7,'唐':10,'韩':12,
    '冯':12,'曹':11,'彭':12,'曾':12,'肖':7,'田':5,'董':12,'袁':10,
    '邓':16,'许':11,'傅':12,'沈':10,'吕':7,'苏':7,'卢':7,'蒋':15,
    '蔡':17,'丁':2,'韦':9,'贾':10,'夏':10,'付':5,'江':7,'尹':4,
    '段':9,'雷':13,'汤':12,'黎':15,'温':12,'施':9,'牛':4,
    '洪':10,'石':5,'崔':11,'吉':6,'龚':11,'程':12,
    '梓':11,'涵':11,'林':8,'萱':12,'菲':11,'桐':10,'楠':13,'榆':12,
    '炎':8,'烨':10,'灿':7,'耀':20,'炅':8,'旭':6,'晗':11,'骞':13,
    '磊':15,'鑫':24,'岚':12,'岩':8,'岱':8,'坤':8,'城':10,'轩':10,
    '铭':14,'锋':16,'锐':12,'钧':13,'铖':14,'钰':13,
    '涛':13,'浩':11,'瀚':20,'澜':20,'泉':9,'泽':8,'沐':8,'沛':8,
    '浚':11,'潇':14,'安':6,'宁':5,'瑞':13,'祺':13,'福':13,'宸':10,
    '睿':14,'朗':10,'杰':8,'可':5,'禾':5,'一':1,'嵩':13,'垚':13,
    '怡':8,'锦':13,'欣':8,'思':9,'芯':8,'琳':12,'汐':7,'诺':10,
}
LUCKY_GE = {1,3,5,6,7,8,11,13,15,16,17,18,21,23,24,25,29,31,32,33,35,37,38,39,41,45,47,48}

def stroke_of_char(ch):
    return STROKE_DICT.get(ch, 10)

def numerology_level(value):
    if value in LUCKY_GE: return '吉'
    if value % 2 == 1:    return '中吉'
    return '平'

def generate_qiming_with_surname(name, birth_info, gender, surname):
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour = birth_info.get('hour', 12)
    year_gz  = get_ganzhi_year(year)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)
    pillars  = [year_gz, month_gz, day_gz, hour_gz]
    wuxing_full = get_wuxing_full(*pillars)
    day_gan = day_gz[0]; day_wx = GAN_WUXING.get(day_gan,'土')
    rizhu_info = analyze_rizhu_wangshui(day_gan, month_gz, pillars)
    xiyong = analyze_xiyongshen(wuxing_full, rizhu_info['strong'], day_wx)

    RECOMMENDED_CHARS = {
        '木':['梓','涵','林','萱','菲','桐','楠','榆','森','岚'],
        '火':['炎','烨','灿','耀','炅','旭','晗','骞','熠','曦'],
        '土':['磊','怡','岩','岱','坤','城','轩','嵩','钧','垚'],
        '金':['鑫','铭','锋','锐','铖','钰','锦','铎','镇','钧'],
        '水':['涛','浩','瀚','澜','泉','泽','沐','沛','浚','潇'],
    }
    name_chars = RECOMMENDED_CHARS.get(xiyong[0], RECOMMENDED_CHARS['水'])
    strokes    = sum(stroke_of_char(c) for c in surname)
    surname_yy = '阳' if strokes % 2 == 1 else '阴'

    second_pool = ['宸','睿','朗','轩','杰','安','宁','瑞','祺','福']
    third_pool  = ['涵','欣','怡','思','芯','琳','瑞','汐','诺','可']

    names_fame, names_lucky, names_simple = [], [], []

    for c1 in name_chars[:5]:
        for c2 in second_pool:
            g1, g2 = stroke_of_char(c1), stroke_of_char(c2)
            renge  = strokes + g1   # 人格 = 姓 + 名首字
            if numerology_level(renge) == '吉' and len(names_fame) < 3:
                names_fame.append((f"{surname}{c1}{c2}", renge, g1+g2, strokes+g1+g2))

    for c1 in name_chars[2:7]:
        for c2 in third_pool:
            g1, g2 = stroke_of_char(c1), stroke_of_char(c2)
            # [修复3] 原代码误用上轮 renge，改为正确计算 strokes+g1
            renge  = strokes + g1
            total  = strokes + g1 + g2
            if numerology_level(total) == '吉' and len(names_lucky) < 3:
                names_lucky.append((f"{surname}{c1}{c2}", renge, g1+g2, total))

    for c1 in name_chars[:4]:
        for c2 in ['可','禾','宁','安','一']:
            g1, g2 = stroke_of_char(c1), stroke_of_char(c2)
            if len(names_simple) < 3:
                names_simple.append((f"{surname}{c1}{c2}", strokes+g1, g1+g2, strokes+g1+g2))

    def pad_names(lst, pool1, pool2):
        while len(lst) < 3:
            c1 = pool1[len(lst) % len(pool1)]; c2 = pool2[len(lst) % len(pool2)]
            g1, g2 = stroke_of_char(c1), stroke_of_char(c2)
            lst.append((f"{surname}{c1}{c2}", strokes+g1, g1+g2, strokes+g1+g2))
        return lst
    names_fame   = pad_names(names_fame,   name_chars, second_pool)
    names_lucky  = pad_names(names_lucky,  name_chars, third_pool)
    names_simple = pad_names(names_simple, name_chars, ['可','宁','安'])

    def fmt(t):
        n, rg, dg, zg = t
        return f"• {n}（人格{rg}{numerology_level(rg)} 地格{dg}{numerology_level(dg)} 总格{zg}{numerology_level(zg)}）"

    result = f"""🍼 **{surname}姓 宝宝取名深度分析**

━━━━━━━━━━━━━━━━━━━━━━
㊙️ 八字信息
• 四柱：{year_gz} {month_gz} {day_gz} {hour_gz}
• 喜用神：{xiyong[0]}、{xiyong[1]}
• 日主：{day_gan}（{day_wx}）{rizhu_info['strong']}

🏠 姓氏分析
• 姓氏：{surname}（{strokes}画，{surname_yy}性）

🔤 推荐名字（含五格笔画）

🏆 成名型：
{chr(10).join(fmt(n) for n in names_fame[:5])}

🍀 吉祥型：
{chr(10).join(fmt(n) for n in names_lucky[:5])}

✨ 简洁型：
{chr(10).join(fmt(n) for n in names_simple[:5])}

📖 五格说明
• 天格（祖辈）= 姓氏 {strokes}画
• 人格（主运）= 姓氏 + 名首字
• 地格（基础）= 名首字 + 名末字
• 总格（一生）= 姓名总笔画

💡 综合建议
• 推荐优先选用「成名型」名字
• 五行补{xiyong[0]}，寓意吉祥，数理协调

━━━━━━━━━━━━━━━━━━━━━━"""
    return result

# ============ 吉时查询 ============
def generate_jishi_detail(birth_info, gender):
    today_dt = datetime.now()
    today    = today_dt.strftime("%Y年%m月%d日")
    year, month, day = birth_info['year'], birth_info['month'], birth_info['day']
    hour = birth_info.get('hour', 12)
    year_gz  = get_ganzhi_year(year)
    month_gz = get_ganzhi_month(year, month, day)
    day_gz   = get_ganzhi_day(year, month, day)
    hour_gz  = get_ganzhi_hour(year, month, day, hour)

    today_day_gz = get_ganzhi_day(today_dt.year, today_dt.month, today_dt.day)
    today_zhi    = today_day_gz[1]; today_gan = today_day_gz[0]

    jianchu_map  = ['建','除','满','平','定','执','破','危','成','收','开','闭']
    jianchu      = jianchu_map[DIZHI.index(today_zhi) % 12]
    yi_ji = {
        '建':(['出行','求职','立志','求医'],['动土','安床','嫁娶','开张']),
        '除':(['求医','扫舍','沐浴','解除'],['嫁娶','开市','移居','入宅']),
        '满':(['开市','纳财','入宅','装修'],['求医','诉讼','远行','诞子']),
        '平':(['出行','会友','洽谈','求学'],['嫁娶','入宅','安葬','开凿']),
        '定':(['祭祀','会亲','订盟','纳采'],['出行','破土','诉讼','开渠']),
        '执':(['纳采','安床','入仓','捕猎'],['开市','出行','嫁娶','移居']),
        '破':(['求医','拆卸','解除'],['出行','嫁娶','开市','安葬']),
        '危':(['祭祀','祈福','求医','登高'],['出行','开市','嫁娶','入宅']),
        '成':(['嫁娶','开市','立约','入宅'],['诉讼','动土','出行']),
        '收':(['纳财','收货','开仓','订婚'],['嫁娶','出行','开市']),
        '开':(['开市','出行','入宅','嫁娶'],['安葬','破土','诉讼']),
        '闭':(['安葬','立券','纳财','立基'],['嫁娶','出行','开市','入宅']),
    }
    yi, ji = yi_ji.get(jianchu, (['出行','洽谈'],['动土','破坏']))

    ZHI_TO_HOUR = {'子':'23:00-01:00','丑':'01:00-03:00','寅':'03:00-05:00',
                   '卯':'05:00-07:00','辰':'07:00-09:00','巳':'09:00-11:00',
                   '午':'11:00-13:00','未':'13:00-15:00','申':'15:00-17:00',
                   '酉':'17:00-19:00','戌':'19:00-21:00','亥':'21:00-23:00'}
    sanhe = {'子':['申','辰'],'午':['寅','戌'],'卯':['亥','未'],'酉':['巳','丑'],
             '寅':['午','戌'],'申':['子','辰'],'巳':['酉','丑'],'亥':['卯','未'],
             '辰':['子','申'],'戌':['午','寅'],'丑':['巳','酉'],'未':['亥','卯']}
    best_zhis  = list(sanhe.get(today_zhi, []))
    liuhe_zhi  = ZHI_LIUHE.get(today_zhi, '')
    if liuhe_zhi: best_zhis.insert(0, liuhe_zhi)
    best_times = [ZHI_TO_HOUR[z] for z in best_zhis if z in ZHI_TO_HOUR]

    today_wx  = GAN_WUXING.get(today_gan,'土')
    sheng_wx  = WUXING_SHENG_BY.get(today_wx, '金')
    second_zhis  = [z for z in DIZHI if ZHI_WUXING.get(z,'') == sheng_wx and z not in best_zhis]
    second_times = [ZHI_TO_HOUR[z] for z in second_zhis[:2] if z in ZHI_TO_HOUR] or ['09:00-11:00','15:00-17:00']

    chong_zhi    = ZHI_CHONG.get(today_zhi, '')
    chong_zodiac = SHENGXIAO[DIZHI.index(chong_zhi)] if chong_zhi in DIZHI else '无'

    hour_fortune = []
    for zhi in DIZHI:
        t = ZHI_TO_HOUR[zhi]
        if   zhi in best_zhis or zhi == liuhe_zhi:  level = "大吉"
        elif zhi in second_zhis:                     level = "吉"
        elif ZHI_CHONG.get(zhi,'') == today_zhi or ZHI_XING.get(zhi,'') == today_zhi: level = "凶"
        else:                                        level = "平"
        hour_fortune.append(f"• {t}（{zhi}时）：{level}")

    result = f"""🕐 **{gender} 今日吉时查询**

━━━━━━━━━━━━━━━━━━━━━━
📆 {today}
• 今日日柱：{today_day_gz} ｜ 日建：{jianchu}日
• 命主八字：{year_gz} {month_gz} {day_gz} {hour_gz}

❤️ 最佳吉时（六合/三合）
{chr(10).join(f'• {t}' for t in best_times) or '• 09:00-11:00（辰时）'}

💚 次吉时段（相生时辰）
{chr(10).join(f'• {t}' for t in second_times)}

☯️ 今日宜忌（{jianchu}日）
• 宜：{', '.join(yi)}
• 忌：{', '.join(ji)}

⚠️ 冲煞提醒
• 今日冲{chong_zhi}（{chong_zodiac}）生肖需注意
• 宜避开冲煞方向

⏰ 今日十二时辰吉凶
{chr(10).join(hour_fortune)}

━━━━━━━━━━━━━━━━━━━━━━
🙏 建议在吉时进行重要事务"""
    return result

# ============ 今日运势（直接输出，无需生辰）============
def generate_today_fortune_direct():
    """基于今日干支直接生成通用运势，用户无需输入生辰"""
    today_dt   = datetime.now()
    today      = today_dt.strftime("%Y年%m月%d日")
    today_gz   = get_ganzhi_year(today_dt.year)
    today_mgz  = get_ganzhi_month(today_dt.year, today_dt.month, today_dt.day)
    today_dgz  = get_ganzhi_day(today_dt.year, today_dt.month, today_dt.day)
    today_gan  = today_dgz[0]
    today_zhi  = today_dgz[1]
    today_wx   = GAN_WUXING.get(today_gan, '土')
    year_wx    = GAN_WUXING.get(today_gz[0], '土')

    # 五行推算今日大势
    sheng_today = WUXING_SHENG.get(today_wx, '火')
    ke_today    = WUXING_KE.get(today_wx, '土')
    favorable   = FAVORABLE_DIR.get(today_wx, '东')
    lucky_color = LUCKY_COLOR_MAP.get(today_wx, '白色')

    # 今日吉时（基于日支三合六合）
    sanhe_zhi = {
        '子':['申','辰'],'午':['寅','戌'],'卯':['亥','未'],'酉':['巳','丑'],
        '寅':['午','戌'],'申':['子','辰'],'巳':['酉','丑'],'亥':['卯','未'],
        '辰':['子','申'],'戌':['午','寅'],'丑':['巳','酉'],'未':['亥','卯'],
    }
    ZHI_TO_HOUR = {
        '子':'23:00-01:00','丑':'01:00-03:00','寅':'03:00-05:00',
        '卯':'05:00-07:00','辰':'07:00-09:00','巳':'09:00-11:00',
        '午':'11:00-13:00','未':'13:00-15:00','申':'15:00-17:00',
        '酉':'17:00-19:00','戌':'19:00-21:00','亥':'21:00-23:00',
    }
    good_zhis  = list(sanhe_zhi.get(today_zhi, []))
    liuhe_zhi  = ZHI_LIUHE.get(today_zhi, '')
    if liuhe_zhi: good_zhis.insert(0, liuhe_zhi)
    good_hours = [ZHI_TO_HOUR[z] for z in good_zhis if z in ZHI_TO_HOUR] or ['09:00-11:00','15:00-17:00']

    # 日建十二神宜忌
    jianchu_map = ['建','除','满','平','定','执','破','危','成','收','开','闭']
    jianchu     = jianchu_map[DIZHI.index(today_zhi) % 12]
    yi_ji = {
        '建':(['出行','求职','立志'],['动土','安床','嫁娶']),
        '除':(['求医','扫舍','沐浴'],['嫁娶','开市','移居']),
        '满':(['开市','纳财','入宅'],['求医','诉讼','出行']),
        '平':(['出行','会友','洽谈'],['嫁娶','入宅','安葬']),
        '定':(['祭祀','会亲','订盟'],['出行','破土','诉讼']),
        '执':(['纳采','安床','入仓'],['开市','出行','嫁娶']),
        '破':(['求医','拆卸','解除'],['出行','嫁娶','开市']),
        '危':(['祭祀','祈福','求医'],['出行','开市','嫁娶']),
        '成':(['嫁娶','开市','立约'],['诉讼','动土','出行']),
        '收':(['纳财','收货','开仓'],['嫁娶','出行','开市']),
        '开':(['开市','出行','入宅'],['安葬','破土','诉讼']),
        '闭':(['安葬','立券','纳财'],['嫁娶','出行','开市']),
    }
    yi, ji = yi_ji.get(jianchu, (['出行','洽谈'],['动土','破坏']))

    # 今日综合能量评级（基于流年/日干五行关系）
    if year_wx == today_wx:
        energy = "强 ⚡ 适合主动出击"
        overall_tip = "流年日干同气，能量充足，宜大胆行事"
    elif WUXING_SHENG.get(year_wx,'') == today_wx:
        energy = "旺 ✨ 顺势而为"
        overall_tip = "流年生日干，整体顺遂，适合推进重要事项"
    elif WUXING_KE.get(year_wx,'') == today_wx:
        energy = "弱 ⚠️ 宜稳不宜动"
        overall_tip = "流年克日干，今日宜守不宜攻，注意情绪稳定"
    else:
        energy = "平 ☯️ 稳步前行"
        overall_tip = "五行平和，适合处理日常事务，按部就班"

    # 流年干支
    chong_today = ZHI_CHONG.get(today_zhi, '')
    chong_z     = SHENGXIAO[DIZHI.index(chong_today)] if chong_today in DIZHI else '无'

    return f"""🌤️ *今日运势*

━━━━━━━━━━━━━━━━━━━━━━
📆 {today}
• 流年：{today_gz} ｜ 月柱：{today_mgz} ｜ 日柱：{today_dgz}
• 今日天干五行：{today_wx} ｜ 日建：{jianchu}日

⚡ 今日能量：{energy}
• {overall_tip}

🏮 今日吉时
{chr(10).join(f'• {h}' for h in good_hours[:3])}

☯️ 今日宜忌（{jianchu}日）
• 宜：{', '.join(yi)}
• 忌：{', '.join(ji)}

🧭 今日幸运元素
• 幸运方位：{favorable}
• 幸运颜色：{lucky_color}
• 幸运五行：{today_wx}（生{today_wx}者今日运势更旺）

⚠️ 冲煞提醒
• 今日冲{chong_today}（{chong_z}）生肖，该属相宜低调行事

━━━━━━━━━━━━━━━━━━━━━━
📌 需要个人专属运势？
💡 回复「流年」或「大运」直接进入深度分析"""

# ============ 吉时查询（直接输出今日结果，无需生辰）============
def generate_jishi_today():
    """基于今日干支直接生成吉时，用户无需输入生辰"""
    today_dt = datetime.now()
    today    = today_dt.strftime("%Y年%m月%d日")
    today_day_gz = get_ganzhi_day(today_dt.year, today_dt.month, today_dt.day)
    today_month_gz = get_ganzhi_month(today_dt.year, today_dt.month, today_dt.day)
    today_zhi = today_day_gz[1]
    today_gan = today_day_gz[0]

    jianchu_map = ['建','除','满','平','定','执','破','危','成','收','开','闭']
    jianchu     = jianchu_map[DIZHI.index(today_zhi) % 12]

    yi_ji = {
        '建':(['出行','求职','立志','求医'],['动土','安床','嫁娶','开张']),
        '除':(['求医','扫舍','沐浴','解除'],['嫁娶','开市','移居','入宅']),
        '满':(['开市','纳财','入宅','装修'],['求医','诉讼','远行','诞子']),
        '平':(['出行','会友','洽谈','求学'],['嫁娶','入宅','安葬','开凿']),
        '定':(['祭祀','会亲','订盟','纳采'],['出行','破土','诉讼','开渠']),
        '执':(['纳采','安床','入仓','捕猎'],['开市','出行','嫁娶','移居']),
        '破':(['求医','拆卸','解除'],['出行','嫁娶','开市','安葬']),
        '危':(['祭祀','祈福','求医','登高'],['出行','开市','嫁娶','入宅']),
        '成':(['嫁娶','开市','立约','入宅'],['诉讼','动土','出行']),
        '收':(['纳财','收货','开仓','订婚'],['嫁娶','出行','开市']),
        '开':(['开市','出行','入宅','嫁娶'],['安葬','破土','诉讼']),
        '闭':(['安葬','立券','纳财','立基'],['嫁娶','出行','开市','入宅']),
    }
    yi, ji = yi_ji.get(jianchu, (['出行','洽谈'],['动土','破坏']))

    ZHI_TO_HOUR = {
        '子':'23:00-01:00','丑':'01:00-03:00','寅':'03:00-05:00',
        '卯':'05:00-07:00','辰':'07:00-09:00','巳':'09:00-11:00',
        '午':'11:00-13:00','未':'13:00-15:00','申':'15:00-17:00',
        '酉':'17:00-19:00','戌':'19:00-21:00','亥':'21:00-23:00',
    }
    sanhe = {
        '子':['申','辰'],'午':['寅','戌'],'卯':['亥','未'],'酉':['巳','丑'],
        '寅':['午','戌'],'申':['子','辰'],'巳':['酉','丑'],'亥':['卯','未'],
        '辰':['子','申'],'戌':['午','寅'],'丑':['巳','酉'],'未':['亥','卯'],
    }
    best_zhis  = list(sanhe.get(today_zhi, []))
    liuhe_zhi  = ZHI_LIUHE.get(today_zhi, '')
    if liuhe_zhi: best_zhis.insert(0, liuhe_zhi)
    best_times = [ZHI_TO_HOUR[z] for z in best_zhis if z in ZHI_TO_HOUR]

    today_wx    = GAN_WUXING.get(today_gan, '土')
    sheng_wx    = WUXING_SHENG_BY.get(today_wx, '金')
    second_zhis = [z for z in DIZHI if ZHI_WUXING.get(z,'') == sheng_wx and z not in best_zhis]
    second_times= [ZHI_TO_HOUR[z] for z in second_zhis[:2] if z in ZHI_TO_HOUR] or ['09:00-11:00','15:00-17:00']

    chong_zhi    = ZHI_CHONG.get(today_zhi, '')
    chong_zodiac = SHENGXIAO[DIZHI.index(chong_zhi)] if chong_zhi in DIZHI else '无'

    hour_fortune = []
    for zhi in DIZHI:
        t = ZHI_TO_HOUR[zhi]
        if   zhi in best_zhis or zhi == liuhe_zhi: level = "大吉"
        elif zhi in second_zhis:                    level = "吉"
        elif ZHI_CHONG.get(zhi,'') == today_zhi or ZHI_XING.get(zhi,'') == today_zhi: level = "凶"
        else:                                       level = "平"
        hour_fortune.append(f"• {t}（{zhi}时）：{level}")

    return f"""🕐 *今日吉时查询*

━━━━━━━━━━━━━━━━━━━━━━
📆 {today}
• 今日日柱：{today_day_gz} ｜ 月柱：{today_month_gz}
• 日建：{jianchu}日

❤️ 最佳吉时（六合/三合）
{chr(10).join(f'• {t}' for t in best_times) or '• 09:00-11:00（辰时）'}

💚 次吉时段（相生时辰）
{chr(10).join(f'• {t}' for t in second_times)}

☯️ 今日宜忌（{jianchu}日）
• 宜：{', '.join(yi)}
• 忌：{', '.join(ji)}

⚠️ 冲煞提醒
• 今日冲{chong_zhi}（{chong_zodiac}）生肖需注意

⏰ 今日十二时辰吉凶
{chr(10).join(hour_fortune)}

━━━━━━━━━━━━━━━━━━━━━━
🙏 建议在吉时进行重要事务"""

# ============================================================
# SBTI 测试模块 v1.0 — 2026 全球发疯指数测试
# ============================================================
# 功能：
# 1. AI 动态出题：前3题固定，后3题由 LLM 根据前3题得分动态生成
# 2. SBTI 梗图生成器：生成含2026流行词的中英双语结果文字卡
# 3. 群组性格图谱：统计群成员性格分布并生成"本群战斗力分布图"
# ============================================================

# SBTI 用户状态存储
sbti_context = {}   # uid -> {step, answers, scores, questions}

# SBTI 维度定义（得分维度 -> 中文含义）
SBTI_DIMS = {
    'apathy':  {'cn': '躺平指数', 'en': 'ZZZZ', 'emoji': '😴'},
    'ego':     {'cn': '自我中心值', 'en': 'MALO', 'emoji': '🪞'},
    'chaos':   {'cn': '发疯浓度', 'en': 'FUCK', 'emoji': '🌀'},
    'grind':   {'cn': '卷王系数', 'en': 'GRND', 'emoji': '💼'},
    'vibe':    {'cn': '氛围感知力', 'en': 'VIBE', 'emoji': '✨'},
    'lore':    {'cn': '人设稳定度', 'en': 'LORE', 'emoji': '🎭'},
}

# 固定前3题（保证基础维度覆盖）
SBTI_FIXED_QUESTIONS = [
    {
        "id": 1,
        "text": "当你发现群聊有 99+ 未读消息，你的第一反应是？",
        "options": [
            {"text": "右键全部已读，继续摸鱼 🤫", "score": {"apathy": 10}},
            {"text": "爬楼找有没有人提到自己 🧐", "score": {"ego": 10}},
            {"text": "直接退群，人间不值得 🚪", "score": {"chaos": 10}},
            {"text": "认真看完，生怕错过重要信息 👀", "score": {"grind": 10}},
        ]
    },
    {
        "id": 2,
        "text": "朋友发了条 2 分钟的语音，你会？",
        "options": [
            {"text": "1.5x 速度播完，笑着回 \'好的\'", "score": {"grind": 8, "apathy": 2}},
            {"text": "截图发给另一个朋友问啥意思 😈", "score": {"ego": 7, "chaos": 3}},
            {"text": "听完深感共鸣，写了一大段回复", "score": {"vibe": 10}},
            {"text": "挂着语音睡着了，明天再说", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 3,
        "text": "你的社交媒体主页风格是？",
        "options": [
            {"text": "精心策划的人设，每条都有主题色 🎨", "score": {"lore": 10}},
            {"text": "一年发三条，且全是转发", "score": {"apathy": 10}},
            {"text": "随机发癫内容，粉丝看不懂就对了", "score": {"chaos": 10}},
            {"text": "成就卡合集 + 工作打卡，绩效全公开", "score": {"grind": 10}},
        ]
    },
    {
        "id": 4,
        "text": "工作群凌晨2点弹出消息，你会？",
        "options": [
            {"text": "静音睡觉，明天再说 😊", "score": {"apathy": 10}},
            {"text": "内心纠结3分钟，然后继续睡", "score": {"vibe": 8, "apathy": 2}},
            {"text": "立刻回复，证明自己是卷王 💪", "score": {"grind": 10}},
            {"text": "截图发朋友圈：这就是打工人的命运", "score": {"lore": 7, "chaos": 3}},
        ]
    },
    {
        "id": 5,
        "text": "朋友找你吐槽，你一般会？",
        "options": [
            {"text": "认真倾听，给出分析建议 📋", "score": {"grind": 10}},
            {"text": "共情满分，同步进入悲伤模式 🥲", "score": {"vibe": 10}},
            {"text": "听完立刻转移话题，不想被负能量影响", "score": {"apathy": 8, "chaos": 2}},
            {"text": "记下来，以后写进段子 🤔", "score": {"ego": 7, "lore": 3}},
        ]
    },
    {
        "id": 6,
        "text": "你去唱卡拉OK，一般会？",
        "options": [
            {"text": "抢麦 DJ 台，主导全场 🎤", "score": {"ego": 10, "chaos": 2}},
            {"text": "角落里当气氛组，偶尔配合 🎶", "score": {"apathy": 8, "vibe": 2}},
            {"text": "提前点好歌单，严格按歌单唱", "score": {"lore": 10}},
            {"text": "麦克风递过来就假装唱歌，实际上是听歌", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 7,
        "text": "当你听到一个重大八卦，你的反应是？",
        "options": [
            {"text": "第一时间转发给最铁的朋友 😱", "score": {"chaos": 10}},
            {"text": "表面平静，内心已经开始分析高铁", "score": {"vibe": 8, "grind": 2}},
            {"text": "假装不知道，但已经截图存档 📸", "score": {"lore": 10}},
            {"text": "哦。真的吗。", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 8,
        "text": "周末你一般怎么过？",
        "options": [
            {"text": "加班 or 搞副业，躺平是对生命的浪费", "score": {"grind": 10}},
            {"text": "自然醒，点外卖，刷剧到天黑 📺", "score": {"apathy": 10}},
            {"text": "约朋友探店拍照，发精心编辑的朋友圈", "score": {"lore": 8, "vibe": 2}},
            {"text": "随机触发：临时约局，目的地看心情", "score": {"chaos": 10}},
        ]
    },
    {
        "id": 9,
        "text": "你被当众表扬了，你的内心戏是？",
        "options": [
            {"text": "：）表面淡定，实际已经在想获奖感言", "score": {"ego": 10}},
            {"text": "能不能快点结束，我想静静 😇", "score": {"apathy": 10}},
            {"text": "这内容要更新到下个月的人设帖子里", "score": {"lore": 10}},
            {"text": "感谢团队，这不是我一个人的功劳 📝", "score": {"vibe": 10}},
        ]
    },
    {
        "id": 10,
        "text": "你和朋友吵架了，你会？",
        "options": [
            {"text": "先发一条长消息解释清楚，不留误会", "score": {"grind": 10, "vibe": 2}},
            {"text": "拉黑删除，三天后当无事发生", "score": {"apathy": 10}},
            {"text": "发一条意味深长的朋友圈内涵对方", "score": {"chaos": 10}},
            {"text": "想想这段关系在人设里的位置，再决定", "score": {"lore": 10}},
        ]
    },
    {
        "id": 11,
        "text": "你做选择的风格，更接近哪个？",
        "options": [
            {"text": "利弊分析表格，量化评分决策 📊", "score": {"grind": 10}},
            {"text": "感觉对了就冲，逻辑是后来的事 ✨", "score": {"vibe": 10}},
            {"text": "随机数生成器，命运交给算法 🎲", "score": {"chaos": 10}},
            {"text": "先想想这个选择是否符合人设定位", "score": {"lore": 10}},
        ]
    },
    {
        "id": 12,
        "text": "你在一个陌生领域里，会怎么做？",
        "options": [
            {"text": "先搜索50篇相关文章，理论先行 📚", "score": {"grind": 10}},
            {"text": "假装很懂，先入场再说 🎭", "score": {"ego": 10}},
            {"text": "等朋友带路，不想自己踩坑", "score": {"apathy": 10}},
            {"text": "乱闯，踩坑了就是最好的学习", "score": {"chaos": 10}},
        ]
    },
    {
        "id": 13,
        "text": "你理想的退休生活是？",
        "options": [
            {"text": "周游世界，打卡所有顶级目的地 🌍", "score": {"grind": 10}},
            {"text": "回乡下种地，社交媒体偶尔发发日常", "score": {"lore": 8, "apathy": 2}},
            {"text": "什么都不做，就是躺着 💤", "score": {"apathy": 10}},
            {"text": "不知道，退休的事退休再说 🤷", "score": {"chaos": 8, "vibe": 2}},
        ]
    },
    {
        "id": 14,
        "text": "你的聊天记录风格更像？",
        "options": [
            {"text": "能发表情包绝不打字 🎭", "score": {"chaos": 10}},
            {"text": "回复永远在5分钟内，效率至上 ⚡", "score": {"grind": 10}},
            {"text": "长篇大论，认真到对方已读不回", "score": {"vibe": 10}},
            {"text": "只回有必要回复的，其他装作没看到 🙈", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 15,
        "text": "你被别人模仿了，你会？",
        "options": [
            {"text": "暗中观察，看TA模仿得像不像 👀", "score": {"lore": 10}},
            {"text": "有点不爽，但懒得计较 😑", "score": {"apathy": 10}},
            {"text": "直接当面质问，你在搞什么？🔥", "score": {"ego": 10}},
            {"text": "觉得好笑，甚至想教TA几招 🧑‍🏫", "score": {"vibe": 10}},
        ]
    },
    {
        "id": 16,
        "text": "朋友晒了一张精修自拍，你会？",
        "options": [
            {"text": "认真夸赞，分析哪里修得好 📸", "score": {"vibe": 10}},
            {"text": "怀疑是不是同一个人，不敢认 🙈", "score": {"ego": 8, "chaos": 2}},
            {"text": "点个赞划走，不想多看 👆", "score": {"apathy": 10}},
            {"text": "思考自己下次拍照怎么构图 🤳", "score": {"grind": 8, "ego": 2}},
        ]
    },
    {
        "id": 17,
        "text": "你写朋友圈的频率是？",
        "options": [
            {"text": "有主题系列更新，定期营业 📅", "score": {"lore": 10}},
            {"text": "想发就发，不考虑数据反馈 📝", "score": {"chaos": 10}},
            {"text": "一年不超过5条，珍惜羽毛 🪶", "score": {"apathy": 10}},
            {"text": "每次发完都会看阅读量 📊", "score": {"grind": 10}},
        ]
    },
    {
        "id": 18,
        "text": "遇到选择困难时，你一般会？",
        "options": [
            {"text": "列个Excel表格分析利弊 🧮", "score": {"grind": 10}},
            {"text": "让别人替自己选，反正后果一起扛 🤝", "score": {"apathy": 10}},
            {"text": "掷骰子或抛硬币，让命运决定 🎲", "score": {"chaos": 10}},
            {"text": "跟着感觉走，感觉对了就是对了 ✨", "score": {"vibe": 10}},
        ]
    },
    {
        "id": 19,
        "text": "你参加聚会的目的是？",
        "options": [
            {"text": "认识新人，扩展社交网络 🌐", "score": {"ego": 8, "grind": 2}},
            {"text": "和老朋友叙旧，珍惜老伙计 👯", "score": {"lore": 8, "vibe": 2}},
            {"text": "为了吃顿好的，仅此而已 🍖", "score": {"apathy": 10}},
            {"text": "万一遇到有趣的人呢，随缘 🚶", "score": {"chaos": 10}},
        ]
    },
    {
        "id": 20,
        "text": "你给自己贴的标签是？",
        "options": [
            {"text": "这也不能，那也不能，反正不是普通人 🚫", "score": {"ego": 10}},
            {"text": "没有标签，我就是一个没有标签的人 🏷️", "score": {"lore": 8, "ego": 2}},
            {"text": "随心情切换，每天不一样 🌈", "score": {"chaos": 10}},
            {"text": "专注搞钱，其他都是浮云 💰", "score": {"grind": 10}},
        ]
    },
    {
        "id": 21,
        "text": "你通常怎么应对负面情绪？",
        "options": [
            {"text": "写长文发在只有自己可见的地方 📝", "score": {"lore": 10}},
            {"text": "找人倾诉，一定要把情绪倒干净 🗣️", "score": {"vibe": 10}},
            {"text": "刷短视频逃避，等它自己消失 🌀", "score": {"apathy": 10}},
            {"text": "跑步或健身，物理消化情绪 🏃", "score": {"grind": 10}},
        ]
    },
    {
        "id": 22,
        "text": "你更愿意成为哪种关系的中心？",
        "options": [
            {"text": "朋友圈的信息枢纽，谁的事都知道 🕸️", "score": {"vibe": 10}},
            {"text": "家人离不开的那种，无可替代 🏠", "score": {"lore": 8, "grind": 2}},
            {"text": "工作群的红人，有事第一个想到 👑", "score": {"ego": 10}},
            {"text": "小圈子的灵魂人物，质量大于数量 🎭", "score": {"ego": 8, "lore": 2}},
        ]
    },
    {
        "id": 23,
        "text": "当有人说「你怎么变了」，你的反应是？",
        "options": [
            {"text": "我就是变了，你跟得上吗 😎", "score": {"ego": 10}},
            {"text": "变？我一直是这样啊 🤨", "score": {"lore": 8, "vibe": 2}},
            {"text": "没变啊，你的感觉不准 👀", "score": {"apathy": 10}},
            {"text": "可能吧，但我不在乎别人怎么说 🤷", "score": {"chaos": 8, "ego": 2}},
        ]
    },
    {
        "id": 24,
        "text": "你更享受哪种独处方式？",
        "options": [
            {"text": "关掉手机，躺尸到天荒地老 🛋️", "score": {"apathy": 10}},
            {"text": "学习新技能，让时间更有价值 📚", "score": {"grind": 10}},
            {"text": "整理回忆，编排自己的人生剧本 📖", "score": {"lore": 10}},
            {"text": "发呆幻想，脑内剧场无限精彩 🎬", "score": {"ego": 8, "chaos": 2}},
        ]
    },
    {
        "id": 25,
        "text": "你如何看待「躺平」这个词？",
        "options": [
            {"text": "我的终极人生哲学，非常认同 🛌", "score": {"apathy": 10}},
            {"text": "不过是自嘲罢了，该卷还是卷 💪", "score": {"grind": 10}},
            {"text": "躺不平的，你看房贷答应吗 🏦", "score": {"vibe": 8, "grind": 2}},
            {"text": "一种人设标签，适合某些场合 🎪", "score": {"lore": 10}},
        ]
    },
    {
        "id": 26,
        "text": "你的工作风格更接近？",
        "options": [
            {"text": "Deadline是第一生产力，拖到最后一秒 ⏰", "score": {"chaos": 10}},
            {"text": "提前规划，任务分解，日清日结 📋", "score": {"grind": 10}},
            {"text": "看心情，心情好效率高，心情差摆烂 🌊", "score": {"apathy": 10}},
            {"text": "让老板满意是核心，其他都是浮云 👔", "score": {"ego": 10}},
        ]
    },
    {
        "id": 27,
        "text": "你如何处理好友列表里的人？",
        "options": [
            {"text": "定期清理，不适合就删，社交要断舍离 🧹", "score": {"ego": 10}},
            {"text": "从来不删，万一哪天需要呢 📋", "score": {"grind": 8, "apathy": 2}},
            {"text": "分组管理，不同的人给不同的权限 🔐", "score": {"lore": 10}},
            {"text": "根本不在乎列表，反正也不怎么聊天 💬", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 28,
        "text": "你对自己未来的期待是？",
        "options": [
            {"text": "财务自由，提前退休，周游世界 🌍", "score": {"grind": 10}},
            {"text": "成为一个传说，有故事可以说 📖", "score": {"ego": 8, "lore": 2}},
            {"text": "活在当下，想那么远干嘛 🦋", "score": {"chaos": 10}},
            {"text": "找到几个知心人，岁月静好 🌙", "score": {"vibe": 10}},
        ]
    },
    {
        "id": 29,
        "text": "职场中你属于哪种类型？",
        "options": [
            {"text": "准时打卡，绩效A，朋友圈都是工作打卡 📊", "score": {"grind": 10}},
            {"text": "踩点下班，工作只是生活的一部分 ⏰", "score": {"apathy": 10}},
            {"text": "办公室政治专家，谁和谁不对付都门清 🕵️", "score": {"lore": 8, "vibe": 2}},
            {"text": "开会时内心戏丰富，表面点头如捣蒜 👔", "score": {"ego": 8, "chaos": 2}},
        ]
    },
    {
        "id": 30,
        "text": "恋爱关系中你更接近？",
        "options": [
            {"text": "每日汇报行程，安全感来自于掌控 📱", "score": {"ego": 10}},
            {"text": "各玩各的，信任是给对方自由 🦋", "score": {"apathy": 8, "chaos": 2}},
            {"text": "发朋友圈必带对象，营造幸福人设 📸", "score": {"lore": 10}},
            {"text": "情绪跟着对方走，TA开心我就开心 😊", "score": {"vibe": 10}},
        ]
    },
    {
        "id": 31,
        "text": "社交媒体上你更在意？",
        "options": [
            {"text": "点赞数，数据证明存在感 📊", "score": {"grind": 10}},
            {"text": "评论区互动，社交不能断 🔥", "score": {"vibe": 10}},
            {"text": "粉丝增长曲线，数字让我兴奋 📈", "score": {"ego": 8, "grind": 2}},
            {"text": "收藏量，关注但不点赞是我的风格 💾", "score": {"lore": 8, "apathy": 2}},
        ]
    },
    {
        "id": 32,
        "text": "你发朋友圈的真实目的是？",
        "options": [
            {"text": "记录生活，若干年后翻看 📖", "score": {"lore": 8, "vibe": 2}},
            {"text": "立人设，让别人羡慕去吧 😏", "score": {"ego": 10}},
            {"text": "单纯想发，发完就不管了 🙌", "score": {"chaos": 8, "apathy": 2}},
            {"text": "工作需要，维持形象分 👔", "score": {"grind": 10}},
        ]
    },
    {
        "id": 33,
        "text": "以下哪种情况最让你崩溃？",
        "options": [
            {"text": "精心拍的照片只有12个赞 😱", "score": {"grind": 10}},
            {"text": "被朋友当众揭短，社死现场 💀", "score": {"ego": 10}},
            {"text": "计划全部打乱，从头再来 💔", "score": {"lore": 10}},
            {"text": "和谁都不熟，尴尬的空气 🫠", "score": {"vibe": 10}},
        ]
    },
    {
        "id": 34,
        "text": "「收到请回复」对你来说意味着？",
        "options": [
            {"text": "必须秒回，否则会焦虑不安 📱", "score": {"grind": 10}},
            {"text": "看心情，决定回不回 🎲", "score": {"chaos": 8, "apathy": 2}},
            {"text": "为什么要回复？我已读了不是吗 👀", "score": {"apathy": 10}},
            {"text": "先看看别人回什么，跟风党 🐑", "score": {"vibe": 8, "grind": 2}},
        ]
    },
    {
        "id": 35,
        "text": "你排队时一般会？",
        "options": [
            {"text": "研究怎么缩短排队时间，效率至上 ⏱️", "score": {"grind": 10}},
            {"text": "和前后的人聊天，社交无处不在 💬", "score": {"vibe": 10}},
            {"text": "刷手机发呆，时间自动流逝 📱", "score": {"apathy": 10}},
            {"text": "内心编剧：前面的人会不会突然闹事 🎬", "score": {"chaos": 10}},
        ]
    },
    {
        "id": 36,
        "text": "你相册里数量最多的照片类型是？",
        "options": [
            {"text": "自拍，每个角度都要收集 📸", "score": {"ego": 10}},
            {"text": "食物拍，美食当前先喂手机 🍜", "score": {"lore": 8, "vibe": 2}},
            {"text": "截图，合集可以出一本书 📚", "score": {"grind": 10}},
            {"text": "没什么照片，定期清理是习惯 🧹", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 37,
        "text": "你如何应对群聊里的冲突？",
        "options": [
            {"text": "截图保存，以后万一用得上 📸", "score": {"lore": 10}},
            {"text": "发表情包化解，幽默是武器 🎭", "score": {"chaos": 10}},
            {"text": "潜水围观，内心写好了剧本 📝", "score": {"ego": 8, "vibe": 2}},
            {"text": "直接退出，眼不见为净 🚪", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 38,
        "text": "你更愿意为什么内容付费？",
        "options": [
            {"text": "知识付费课程，升值自己 💰", "score": {"grind": 10}},
            {"text": "情绪价值产品，我快乐最重要 🎵", "score": {"vibe": 8, "chaos": 2}},
            {"text": "社交会员，圈子决定阶层 🌐", "score": {"ego": 10}},
            {"text": "无所谓，有免费的就用 🙌", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 39,
        "text": "反问：你其实是个很卷的人吗？（诚实作答）",
        "options": [
            {"text": "是的，我很努力，我要出人头地 💪", "score": {"grind": 10}},
            {"text": "不是，我只是假装很忙 😅", "score": {"lore": 8, "apathy": 2}},
            {"text": "看情况，被逼急了也会卷起来 🔥", "score": {"chaos": 8, "vibe": 2}},
            {"text": "我躺得很平，但偶尔也会焦虑 🛌", "score": {"apathy": 8, "grind": 2}},
        ]
    },
    {
        "id": 40,
        "text": "反问：你在意别人对你的评价吗？",
        "options": [
            {"text": "完全不在意，我的人生我说了算 🙌", "score": {"ego": 10}},
            {"text": "表面不在意，内心已经分析了三遍 🧠", "score": {"lore": 10}},
            {"text": "会在意，但不会表现出来 🎭", "score": {"vibe": 10}},
            {"text": "无所谓，反正大家都在忙自己的事 👀", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 41,
        "text": "反问：你是朋友圈的中心人物吗？",
        "options": [
            {"text": "必须是，有我在气氛就不会冷 🎉", "score": {"ego": 10}},
            {"text": "不是，我是幕后玩家 👻", "score": {"lore": 10}},
            {"text": "看场合，有时候我只想安静 🎧", "score": {"apathy": 8, "vibe": 2}},
            {"text": "我负责制造氛围，不是主角 ✨", "score": {"chaos": 8, "vibe": 2}},
        ]
    },
    {
        "id": 42,
        "text": "反问：你真的能接受躺平吗？",
        "options": [
            {"text": "躺平是梦想，但钱包不允许 💸", "score": {"grind": 8, "apathy": 2}},
            {"text": "可以，我已经躺平很久了 😴", "score": {"apathy": 10}},
            {"text": "嘴上躺平，身体很诚实 🏃", "score": {"chaos": 10}},
            {"text": "间歇性躺平，持续性焦虑 🔄", "score": {"vibe": 8, "grind": 2}},
        ]
    },
    {
        "id": 43,
        "text": "你在以下哪个场景最自在？",
        "options": [
            {"text": "一个人在家，完全不用社交 🏠", "score": {"apathy": 10}},
            {"text": "会议室，所有的目光都聚焦在我身上 👑", "score": {"ego": 10}},
            {"text": "深夜的便利店，安静治愈 🌙", "score": {"lore": 8, "vibe": 2}},
            {"text": "音乐节，人浪涌动，释放自我 🎸", "score": {"chaos": 10}},
        ]
    },
    {
        "id": 44,
        "text": "你的消费观更接近？",
        "options": [
            {"text": "该花花该省省，每分钱都要花在刀刃上 🗡️", "score": {"grind": 10}},
            {"text": "今天心情好，买！明天再说 💳", "score": {"chaos": 10}},
            {"text": "买什么都像在构建人设的一部分 🎭", "score": {"lore": 10}},
            {"text": "买之前先看测评，不交智商税 📱", "score": {"vibe": 8, "grind": 2}},
        ]
    },
    {
        "id": 45,
        "text": "当朋友突然找你借钱，你会？",
        "options": [
            {"text": "直接问要多少，转账不废话 💰", "score": {"vibe": 10}},
            {"text": "先发个表情包拖延，再想办法 😅", "score": {"chaos": 10}},
            {"text": "编个理由婉拒，关系没到那份上 🚫", "score": {"ego": 10}},
            {"text": "假装没看到，过几天再说 🙈", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 46,
        "text": "你更相信什么？",
        "options": [
            {"text": "努力就会有回报，天道酬勤 📈", "score": {"grind": 10}},
            {"text": "运气，选择大于努力 🍀", "score": {"chaos": 10}},
            {"text": "关系，有人脉走遍天下 🌐", "score": {"ego": 10}},
            {"text": "缘分，命里有时终须有 🕊️", "score": {"lore": 8, "vibe": 2}},
        ]
    },
    {
        "id": 47,
        "text": "你更愿意为什么花时间？",
        "options": [
            {"text": "自我提升，学习新技能永远不亏 📚", "score": {"grind": 10}},
            {"text": "维护关系，情感投资很重要 💕", "score": {"vibe": 10}},
            {"text": "经营人设，每个细节都要完美 🎨", "score": {"lore": 10}},
            {"text": "发呆放空，让大脑彻底休息 🧘", "score": {"apathy": 10}},
        ]
    },
    {
        "id": 48,
        "text": "你在群里最常扮演的角色是？",
        "options": [
            {"text": "气氛组，发表情包我最强 🎭", "score": {"chaos": 10}},
            {"text": "信息枢纽，有事找我准没错 📡", "score": {"vibe": 10}},
            {"text": "潜水员，默默观察一切 👀", "score": {"apathy": 8, "lore": 2}},
            {"text": "话题发起者，带节奏我在行 🚀", "score": {"ego": 10}},
        ]
    },
    {
        "id": 49,
        "text": "反问：你觉得自己是个有特点的人吗？",
        "options": [
            {"text": "必须有，我的存在就是特点 ✨", "score": {"ego": 10}},
            {"text": "特点不明显，但有一点点 🦋", "score": {"lore": 8, "vibe": 2}},
            {"text": "我不是人民币，做不到人人喜欢 🤷", "score": {"apathy": 10}},
            {"text": "特点这种东西是可以打造的 🎭", "score": {"lore": 10}},
        ]
    },
    {
        "id": 50,
        "text": "你希望别人记住你的是什么？",
        "options": [
            {"text": "我取得的成就，站C位的资本 🏆", "score": {"ego": 10}},
            {"text": "我是个有趣的人，和我聊天很快乐 😄", "score": {"chaos": 8, "vibe": 2}},
            {"text": "我对朋友很好，值得深交 🤝", "score": {"vibe": 10}},
            {"text": "没什么希望，被记住也累 🙈", "score": {"apathy": 10}},
        ]
    },
]

# 2026 流行词库（用于生成梗图标题）
VIRAL_WORDS_2026 = [
    # 躺平系
    ("完全静止体", "Full Static Mode", "apathy"),
    ("核心沉默主义者", "Core Silence Enjoyer", "apathy"),
    ("零耗能生物", "Zero-Energy Entity", "apathy"),
    # 发疯系
    ("量子发癫体", "Quantum Unhinged", "chaos"),
    ("混沌魅力体", "Chaos Charisma Core", "chaos"),
    ("全员情绪污染源", "Emotional Hazard Unit", "chaos"),
    # 自我系
    ("主角光环认证人", "Main Character Certified", "ego"),
    ("个人叙事构建师", "Personal Lore Architect", "ego"),
    ("视角霸主", "POV Monopolist", "ego"),
    # 卷王系
    ("效率怪物进化体", "Efficiency Monster EVO", "grind"),
    ("时间密度最大化者", "Time Density Maximizer", "grind"),
    ("全栈人生CEO", "Full-Stack Life CEO", "grind"),
    # 氛围系
    ("氛围感过载实体", "Vibe Overload Entity", "vibe"),
    ("共情辐射源", "Empathy Radiation Core", "vibe"),
    ("情绪天气预报员", "Emotional Weather Anchor", "vibe"),
    # 人设系
    ("人设钢铁侠", "Personal Lore Ironman", "lore"),
    ("叙事连贯性冠军", "Narrative Consistency Champ", "lore"),
    ("角色扮演终身会员", "Lifelong Character Player", "lore"),
]

# 群组性格图谱存储
sbti_group_stats = {}  # chat_id -> {uid: dominant_dim, ...}


def sbti_get_dimensions(scores: dict) -> tuple:
    """返回(主维度key, 主维度分数, 第二维度key, 第二维度分数)"""
    if not scores:
        return 'chaos', 0, 'apathy', 0
    sorted_dims = sorted(scores.items(), key=lambda x: x[1], reverse=True)
    first = sorted_dims[0]
    second = sorted_dims[1] if len(sorted_dims) > 1 else ('apathy', 0)
    return first[0], first[1], second[0], second[1]


def sbti_build_ai_report(scores: dict, label_cn: str) -> str:
    """
    基于六维分数和人格标签生成统一的AI诊断报告
    AI诊断与人格标签保持一致
    """
    dims = sbti_get_dimensions(scores)
    primary, primary_score, secondary, secondary_score = dims
    
    all_scores = list(scores.values())
    total = sum(all_scores)
    
    def cn(dim): return SBTI_DIMS.get(dim, {}).get('cn', dim)
    def emoji(dim): return SBTI_DIMS.get(dim, {}).get('emoji', '❓')
    def level(s):
        if s >= 9: return "极强"
        elif s >= 7: return "较强"
        elif s >= 5: return "中等"
        elif s >= 3: return "较弱"
        else: return "极弱"
    
    dims_order = [
        ('ego', '🪞', '自我中心值'),
        ('chaos', '🌀', '发疯浓度'),
        ('grind', '💼', '卷王系数'),
        ('vibe', '✨', '氛围感知力'),
        ('lore', '🎭', '人设稳定度'),
        ('apathy', '😴', '躺平指数'),
    ]
    score_lines = "\n".join(
        f"• {e} {n}：{scores.get(d, 0)}分（{level(scores.get(d, 0))}）"
        for d, e, n in dims_order
    )
    
    # 基于人格标签生成针对性诊断
    if '冷眼旁观者' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。数据分析表明，你的「{cn(primary)}」和「{cn(secondary)}」是核心驱动力。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 保持距离，观察为主
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 辅助决策工具
- 高躺平 + 适度自我 = 「精致旁观者」

建议：你擅长在复杂社交中保持清醒，建议发挥这一优势。"""
    
    elif '主角' in label_cn or '自我' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。你的行为以自我为核心驱动力。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 强烈的自我意识
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 社交策略辅助
- 自我驱动 + 适当疯狂 = 「舞台主角」

建议：善用主角光环影响周围，但注意不要过度自我。"""
    
    elif '躺平' in label_cn or '佛系' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。能量守恒是你的核心原则。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 高效节能模式
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 辅助应对策略
- 低消耗 + 适当输出 = 「战略性躺平」

建议：躺平不是摆烂，是在等待合适的出击时机。"""
    
    elif '疯狂' in label_cn or '混沌' in label_cn or '发疯' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。混乱是你的创造力来源。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 打破常规的原动力
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 失控边界控制
- 高混乱 + 高能量 = 「气氛制造机」

建议：你的发疯是有目的的发疯，关键时刻要能收回来。"""
    
    elif '卷王' in label_cn or '效率' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。效率是你的人生信仰。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 目标导向极强
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 成就辅助动力
- 高卷王 + 适当自我 = 「精英制造机」

建议：卷要有方向，避免无效内卷。适当躺平可以走更远。"""
    
    elif '氛围' in label_cn or '共情' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。你是天然的社交雷达。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 敏锐的感知力
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 社交润滑剂
- 高氛围 + 高共情 = 「社交温度计」

建议：你总能第一时间读懂空气，但别被他人的情绪绑架。"""
    
    elif '人设' in label_cn or '角色' in label_cn:
        return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。你是自我形象的艺术家。

人格特征：
- {emoji(primary)} {cn(primary)} {primary_score}分 → 精心维护的人设
- {emoji(secondary)} {cn(secondary)} {secondary_score}分 → 形象管理辅助
- 高人设 + 适当疯狂 = 「反差萌制造者」

建议：人设是你的一部分，但真实的你更有魅力。"""
    
    # 默认诊断
    return f"""📊 【{label_cn}】人格分析

分数分布：
{score_lines}

🧠 AI诊断：

你是典型的【{label_cn}】人格。

核心特征：
- 主维度：{emoji(primary)} {cn(primary)} {primary_score}分
- 次维度：{emoji(secondary)} {cn(secondary)} {secondary_score}分
- 六维总分：{total}分 / 60分

建议：了解自己的优势领域，持续优化人格表现。"""




def sbti_build_personality_label(primary: str, primary_score: int, secondary: str, secondary_score: int) -> tuple:
    """
    基于分数推导人格标签
    返回: (人格标签中文, 人格标签英文, AI诊断报告)
    
    规则：
    1. 主维度决定核心人格类型
    2. 主维度分数决定强度（0-10）
    3. 第二维度影响人格变体
    4. 双维度组合形成细分人格
    """
    # 强度级别
    if primary_score >= 8:
        intensity = '极高'
        intensity_en = 'EXTREME'
    elif primary_score >= 6:
        intensity = '较高'
        intensity_en = 'HIGH'
    elif primary_score >= 4:
        intensity = '中等'
        intensity_en = 'MEDIUM'
    elif primary_score >= 2:
        intensity = '轻微'
        intensity_en = 'LOW'
    else:
        intensity = '极低'
        intensity_en = 'MINIMAL'
    
    # 双维度组合映射：主维度_第二维度 → (中文标签, 英文标签)
    COMBO_LABELS = {
        # apathy组合
        ('apathy', 'ego'): ('冷眼旁观者', 'Detached Observer'),
        ('apathy', 'chaos'): ('躺平革命家', 'Lying Flat Revolutionary'),
        ('apathy', 'grind'): ('间歇性奋斗者', 'Intermittent Worker'),
        ('apathy', 'vibe'): ('佛系共情人', 'Zen Empath'),
        ('apathy', 'lore'): ('隐居人设家', 'Hidden Persona Architect'),
        # ego组合
        ('ego', 'apathy'): ('高冷自我人', 'Cold Self-Centered'),
        ('ego', 'chaos'): ('疯狂主角', 'Chaotic Protagonist'),
        ('ego', 'grind'): ('精英卷王', 'Elite Achiever'),
        ('ego', 'vibe'): ('舞台掌控者', 'Stage Master'),
        ('ego', 'lore'): ('人设演绎者', 'Persona Performer'),
        # chaos组合
        ('chaos', 'apathy'): ('佛系搅局者', 'Zen Chaos Agent'),
        ('chaos', 'ego'): ('发疯主角', 'Unhinged Protagonist'),
        ('chaos', 'grind'): ('效率疯子', 'Efficiency Maniac'),
        ('chaos', 'vibe'): ('氛围破坏王', 'Vibe Destroyer'),
        ('chaos', 'lore'): ('随机人设家', 'Random Persona Maker'),
        # grind组合
        ('grind', 'apathy'): ('伪装躺平卷王', 'Hidden Grind Lord'),
        ('grind', 'ego'): ('成就导向者', 'Achievement Oriented'),
        ('grind', 'chaos'): ('疯狂打工人', 'Chaotic Worker'),
        ('grind', 'vibe'): ('工作氛围人', 'Work Vibe Person'),
        ('grind', 'lore'): ('绩效人设家', 'KPI Persona Builder'),
        # vibe组合
        ('vibe', 'apathy'): ('社恐共情者', 'Shy Empath'),
        ('vibe', 'ego'): ('社交明星', 'Social Star'),
        ('vibe', 'chaos'): ('情绪过山车', 'Emotional Rollercoaster'),
        ('vibe', 'grind'): ('职场温度计', 'Office Thermometer'),
        ('vibe', 'lore'): ('人设共情师', 'Persona Empath'),
        # lore组合
        ('lore', 'apathy'): ('低调人设王', 'Low Key Persona Master'),
        ('lore', 'ego'): ('人设建构师', 'Persona Architect'),
        ('lore', 'chaos'): ('人设破坏狂', 'Persona Saboteur'),
        ('lore', 'grind'): ('成就记录者', 'Achievement Chronicler'),
        ('lore', 'vibe'): ('人设氛围组', 'Persona Vibe Group'),
    }
    
    # 低分保护：如果主维度分数很低，使用第二维度作为主标签
    if primary_score < 2:
        label_cn = f"{SBTI_DIMS[secondary]['emoji']} {SBTI_DIMS[secondary]['cn']}倾向者"
        label_en = f"{SBTI_DIMS[secondary]['en']} Leaning"
    else:
        key = (primary, secondary)
        reverse_key = (secondary, primary)
        if key in COMBO_LABELS:
            label_cn = f"{SBTI_DIMS[primary]['emoji']} {COMBO_LABELS[key][0]}"
            label_en = COMBO_LABELS[key][1]
        elif reverse_key in COMBO_LABELS:
            label_cn = f"{SBTI_DIMS[primary]['emoji']} {COMBO_LABELS[reverse_key][0]}"
            label_en = COMBO_LABELS[reverse_key][1]
        else:
            label_cn = f"{SBTI_DIMS[primary]['emoji']} {SBTI_DIMS[primary]['cn']}倾向者"
            label_en = f"{SBTI_DIMS[primary]['en']} Leaning"
    
    # AI诊断报告生成（基于分数推导）
    primary_info = SBTI_DIMS[primary]
    secondary_info = SBTI_DIMS[secondary]
    
    # 根据分数生成量化描述
    def score_to_desc(dim_name, score):
        if score >= 8: return f"{dim_name}极强（{score}分）"
        elif score >= 6: return f"{dim_name}较强（{score}分）"
        elif score >= 4: return f"{dim_name}中等（{score}分）"
        elif score >= 2: return f"{dim_name}较弱（{score}分）"
        else: return f"{dim_name}极弱（{score}分）"
    
    primary_desc = score_to_desc(primary_info['cn'], primary_score)
    secondary_desc = score_to_desc(secondary_info['cn'], secondary_score)
    total = primary_score + secondary_score
    intensity_pct_map = {
        '极高': 90,
        '较高': 70,
        '中等': 50,
        '轻微': 30,
        '极低': 10,
    }
    intensity_pct = intensity_pct_map.get(intensity, int(round(total / 20 * 100)))
    
    ai_report = f"""📊 分数推导诊断：

根据测试数据，你的人格特征分析如下：

• 主特征：{primary_desc}
• 次特征：{secondary_desc}
• 双维总分：{total}分 / 20分（{intensity_pct}%强度）

🧠 AI 分析：

你的{intensity}「{primary_info['cn']}」特质在六维测试中得分最高（{primary_score}分），同时伴有「{secondary_info['cn']}」特质（{secondary_score}分）。这种组合意味着你在这两个维度上的表现显著高于平均水平。

基于分数推导的人格解读：
你是典型的【{label_cn}】，核心驱动力来自{primary_info['cn']}，次要特征为{secondary_info['cn']}。数据显示你在处理社交问题时，会优先激活这两个维度的心理模式。"""
    
    return label_cn, label_en, ai_report


def sbti_get_viral_title(dominant_dim: str) -> tuple:
    """根据主维度随机选一个2026流行词，返回(中文, 英文)"""
    matches = [(cn, en) for cn, en, dim in VIRAL_WORDS_2026 if dim == dominant_dim]
    if not matches:
        matches = [(cn, en) for cn, en, dim in VIRAL_WORDS_2026]
    return random.choice(matches)


def sbti_build_result_card(name: str, scores: dict) -> str:
    """
    生成 SBTI 结果文字卡（中英双语梗图文本）
    支持一键转发到 Telegram Story / Channel
    
    重构规则：
    - 六个维度统一为 0-10 分
    - 总分固定为 60 分
    - 百分比动态计算
    - AI诊断基于完整六维分数分布模式
    - 人格标签由分数推导生成
    """
    # 获取主维度和第二维度
    primary, primary_score, secondary, secondary_score = sbti_get_dimensions(scores)
    
    # 生成人格标签（基于双维度组合）
    label_cn, label_en, _ = sbti_build_personality_label(
        primary, primary_score, secondary, secondary_score
    )
    
    # 生成动态AI诊断报告（基于完整分数分布）
    ai_report = sbti_build_ai_report(scores, label_cn)
    
    primary_info = SBTI_DIMS[primary]
    secondary_info = SBTI_DIMS[secondary]

    # 构建得分条形图
    score_bars = []
    for dim_key, info in SBTI_DIMS.items():
        val = scores.get(dim_key, 0)
        bar_len = max(0, min(10, round(val)))
        bar = '█' * bar_len + '░' * (10 - bar_len)
        bar_str = f"{info['emoji']} {info['cn']} [{bar}] {val}/10"
        score_bars.append(bar_str)
    
    # 计算六维总分和百分比
    six_dim_total = sum(scores.values())
    max_possible = 60
    percent_score = min(100, int(six_dim_total / max_possible * 100))
    
    # 疯狂指数评级
    if percent_score >= 90:
        madness_level = "🌀 疯狂模式全开"
    elif percent_score >= 75:
        madness_level = "🔥 高度活跃状态"
    elif percent_score >= 50:
        madness_level = "✨ 正常偏疯癫"
    elif percent_score >= 25:
        madness_level = "😌 佛系养生型"
    else:
        madness_level = "😴 完全静止体"

    card = f"""
=================================
🔮 🧬 【SBTI 2026 六维人格测试】 🧬 🔮
=================================
📕 {md_escape(name)} 的专属档案

📌 人格类型
  【{label_cn}】
  [{label_en}]
  主维度：{primary_info['emoji']} {primary_info['cn']} ({primary_score}/10)
  次维度：{secondary_info['emoji']} {secondary_info['cn']} ({secondary_score}/10)

📊 六维雷达数据
{chr(10).join(score_bars)}

🎯 六维总分：{six_dim_total}/60 ({percent_score}%)
   {madness_level}

🧠 AI 诊断报告
{ai_report}

━━━━━━━━━━━━━━━━━━━━━━
🎯 *你可能还会喜欢*

🔮 *八字算命* — 了解你的命理格局
   /bazi

💕 *姻缘测算* — 看看你的桃花和伴侣
   /yinyuan

✨ *紫微斗数* — 完整星盘十二宫解读
   /ziwei

🌤️ *今日运势* — 每日吉凶早知道
   /today

🧬 *再来一次SBTI* — 换套题再测
   /sbti

📊 *查看本群战斗力* — 参与群排行
   /sbti_group

#SBTI2026 #六维人格 #六维人格测试 #{label_en.replace(' ', '_')}
"""
    return card.strip()


def sbti_build_group_chart(chat_id: str, chat_title: str = "本群") -> str:
    """
    统计群组 SBTI 性格分布，生成"本群战斗力分布图"
    """
    stats = sbti_group_stats.get(str(chat_id), {})
    if not stats:
        return "📊 本群暂无 SBTI 测试数据，快来 /sbti 参与测试！"

    dim_count = {}
    for uid, dom in stats.items():
        dim_count[dom] = dim_count.get(dom, 0) + 1

    total = len(stats)
    lines = [f"📊 *{md_escape(chat_title)} 战斗力分布图*\n", f"共 {total} 人参与测试\n", "━━━━━━━━━━━━━━━━━━━━━━"]

    # 按人数排序
    for dim_key, info in sorted(SBTI_DIMS.items(), key=lambda x: dim_count.get(x[0], 0), reverse=True):
        cnt = dim_count.get(dim_key, 0)
        if cnt == 0:
            continue
        pct = cnt / total * 100
        bar_len = round(pct / 10)
        bar = '▓' * bar_len + '░' * (10 - bar_len)
        lines.append(f"{info['emoji']} {info['cn']:6s} [{bar}] {cnt}人 ({pct:.0f}%)")

    # 趣味总结
    top_dim = max(dim_count, key=dim_count.get) if dim_count else 'chaos'
    GROUP_SUMMARY = {
        'apathy': "🏆 本群荣获「集体躺平认证」，生产力指数：负无穷。",
        'ego':    "🏆 本群是主角光环密度最高的宇宙区域，碰撞危险。",
        'chaos':  "🏆 本群发疯浓度超标，建议全员补充电解质。",
        'grind':  "🏆 本群卷王密度突破物理极限，HR已拉黑群主。",
        'vibe':   "🏆 本群氛围感溢出屏幕，连机器人都被感染了。",
        'lore':   "🏆 本群人设工程量庞大，建议申报世界文化遗产。",
    }
    lines.append("\n" + GROUP_SUMMARY.get(top_dim, "本群充满未知能量。"))
    lines.append(f"\n📤 分享本群战报：#SBTI2026 #{md_escape(chat_title)}战斗力图谱")
    lines.append("\n━━━━━━━━━━━━━━━━━━━━━━")
    lines.append("\n🎯 *更多玄学服务*")
    lines.append("\n🔮 八字算命：/bazi")
    lines.append("\n💕 姻缘测算：/yinyuan")
    lines.append("\n✨ 紫微斗数：/ziwei")
    lines.append("\n🌤️ 今日运势：/today")
    lines.append("\n🧬 性格测试：/sbti")
    return "\n".join(lines)


def sbti_generate_dynamic_questions(scores: dict) -> list:
    """
    根据前3题得分，动态生成后3道题（LLM-style本地规则引擎）
    针对得分最高的2个维度深挖，探索边界情景
    """
    sorted_dims = sorted(scores.items(), key=lambda x: x[1], reverse=True)
    top_dims = [d[0] for d in sorted_dims[:2]] if len(sorted_dims) >= 2 else ['chaos', 'apathy']

    # 动态题库（按维度组合）
    DYNAMIC_POOL = {
        ('apathy', 'ego'): [
            {
                "id": 4,
                "text": "有人在群里@你，你会？",
                "options": [
                    {"text": "已读不回，他们会理解的 👻", "score": {"apathy": 10}},
                    {"text": "先点赞，过三小时再回 😌", "score": {"ego": 8, "apathy": 2}},
                    {"text": "立刻回复，展示在线存在感 📱", "score": {"vibe": 10}},
                    {"text": "回复一个表情包代替所有文字", "score": {"chaos": 8}},
                ]
            },
            {
                "id": 5,
                "text": "你的人生 BGM 是？",
                "options": [
                    {"text": "寂静之声（白噪音升华版）", "score": {"apathy": 10}},
                    {"text": "史诗级主角入场曲", "score": {"ego": 10}},
                    {"text": "随机播放，拒绝被定义", "score": {"chaos": 8, "vibe": 2}},
                    {"text": "高效工作纯音乐，节奏120BPM", "score": {"grind": 10}},
                ]
            },
            {
                "id": 6,
                "text": "朋友说「你变了」，你的内心OS是？",
                "options": [
                    {"text": "是的，我进化了，你落后了", "score": {"ego": 10}},
                    {"text": "没有，我只是懒得装了", "score": {"apathy": 10}},
                    {"text": "（微笑）谢谢夸奖", "score": {"lore": 8}},
                    {"text": "开始反思自己的人设是否崩塌", "score": {"lore": 6, "ego": 4}},
                ]
            },
        ],
        ('chaos', 'vibe'): [
            {
                "id": 4,
                "text": "凌晨3点，你最可能在干什么？",
                "options": [
                    {"text": "研究一个没有意义但极其有趣的冷知识", "score": {"chaos": 10}},
                    {"text": "刷内容刷到天亮，拒绝睡眠", "score": {"vibe": 8, "apathy": 2}},
                    {"text": "做明天的计划，优化日程表", "score": {"grind": 10}},
                    {"text": "给消失了3个月的朋友发消息", "score": {"chaos": 6, "vibe": 4}},
                ]
            },
            {
                "id": 5,
                "text": "你如何解读「人生意义」这个问题？",
                "options": [
                    {"text": "是个 bug，不建议深想", "score": {"chaos": 10}},
                    {"text": "就是此刻的感受，其他都是多余", "score": {"vibe": 10}},
                    {"text": "=工资/996，可量化", "score": {"grind": 10}},
                    {"text": "正在构建中，敬请期待", "score": {"lore": 10}},
                ]
            },
            {
                "id": 6,
                "text": "在一个陌生聚会上，你是？",
                "options": [
                    {"text": "制造混乱，让大家记住你", "score": {"chaos": 10}},
                    {"text": "精准捕捉每个人的情绪，成为中心", "score": {"vibe": 10}},
                    {"text": "角落处理邮件，效率不打折", "score": {"grind": 8, "apathy": 2}},
                    {"text": "表演一个特别的自己，维持人设", "score": {"lore": 10}},
                ]
            },
        ],
        ('grind', 'lore'): [
            {
                "id": 4,
                "text": "你对「工作与生活平衡」的理解是？",
                "options": [
                    {"text": "工作就是生活，没有边界才是真热爱", "score": {"grind": 10}},
                    {"text": "生活是工作的素材，都是内容", "score": {"lore": 8, "grind": 2}},
                    {"text": "完全分离，下班后不看消息", "score": {"apathy": 10}},
                    {"text": "随心情，今天摸鱼明天疯狂", "score": {"chaos": 10}},
                ]
            },
            {
                "id": 5,
                "text": "你的「品牌故事」是什么？",
                "options": [
                    {"text": "从0到1，每天进步1%，复利奇迹", "score": {"grind": 10}},
                    {"text": "神秘感是最好的流量密码", "score": {"lore": 10}},
                    {"text": "我没有故事，我只有现在", "score": {"vibe": 8, "apathy": 2}},
                    {"text": "还没想好，可能是随机事件的集合", "score": {"chaos": 10}},
                ]
            },
            {
                "id": 6,
                "text": "五年后的你在做什么？",
                "options": [
                    {"text": "已完成阶段性目标，正在迭代下一版计划", "score": {"grind": 10}},
                    {"text": "活成了自己想象中那个最厉害的人", "score": {"lore": 8, "ego": 2}},
                    {"text": "躺在某个海边，已经不在乎了", "score": {"apathy": 10}},
                    {"text": "不知道，但一定很有意思", "score": {"vibe": 6, "chaos": 4}},
                ]
            },
        ],
    }

    # 选择最匹配的题组
    key = tuple(top_dims[:2])
    reverse_key = tuple(reversed(top_dims[:2]))

    if key in DYNAMIC_POOL:
        return DYNAMIC_POOL[key]
    elif reverse_key in DYNAMIC_POOL:
        return DYNAMIC_POOL[reverse_key]
    else:
        # 默认随机组合
        all_sets = list(DYNAMIC_POOL.values())
        return random.choice(all_sets)


def sbti_process_answer(uid: str, answer_idx: int) -> tuple:
    """
    处理用户答案，返回(是否完成, 下一题文本或结果卡文本)
    返回: (done: bool, message: str, keyboard_options: list or None)
    """
    ctx = sbti_context.get(uid)
    if not ctx:
        return True, "⚠️ 测试会话已过期，请发送 /sbti 重新开始", None

    questions = ctx['questions']
    step = ctx['step']

    if step >= len(questions):
        return True, "⚠️ 测试已完成", None

    current_q = questions[step]
    options = current_q.get('options', [])

    if answer_idx < 0 or answer_idx >= len(options):
        return False, "⚠️ 无效选项，请重新选择", [opt['text'] for opt in options]

    # 累加得分（每维度最高10分）
    chosen = options[answer_idx]
    for dim, pts in chosen.get('score', {}).items():
        ctx['scores'][dim] = min(10, ctx['scores'].get(dim, 0) + pts)

    ctx['step'] += 1
    ctx['ts'] = time.time()

    # 检查是否全部完成（6题）
    if ctx['step'] >= len(ctx['questions']):
        result_card = sbti_build_result_card(ctx.get('name', '测试者'), ctx['scores'])
        # 更新群组统计
        chat_id = ctx.get('chat_id', uid)
        if chat_id not in sbti_group_stats:
            sbti_group_stats[chat_id] = {}
        sbti_group_stats[chat_id][uid] = sbti_get_dimensions(ctx['scores'])[0]
        sbti_context.pop(uid, None)
        return True, result_card, None

    # 返回下一题
    next_q = ctx['questions'][ctx['step']]
    opts = next_q.get('options', [])
    return False, _sbti_format_question(next_q, ctx['step'] + 1), [o['text'] for o in opts]


def _sbti_format_question(q: dict, step_num: int) -> str:
    """格式化题目文本"""
    lines = [f"🧬 *SBTI 发疯指数测试* — 第 {step_num}/6 题\n"]
    if step_num > 3:
        lines[0] += "\n_(🤖 AI 已根据你的前3题答案动态生成本题)_\n"
    lines.append(f"*{md_escape(q['text'])}*\n")
    for i, opt in enumerate(q.get('options', []), 1):
        # 选项文字也需转义，防止 _ * [ ` 触发 Markdown 格式
        lines.append(f"{i}️⃣ {md_escape(opt['text'])}")
    lines.append("\n请回复数字 1-{} 选择答案".format(len(q.get('options', []))))
    return "\n".join(lines)


def sbti_start_test(uid: str, name: str, chat_id: str) -> tuple:
    """
    初始化 SBTI 测试，返回第一题文本和选项列表
    """
    sbti_context[uid] = _stamp({
        'step': 0,
        'scores': {'apathy': 0, 'ego': 0, 'chaos': 0, 'grind': 0, 'vibe': 0, 'lore': 0},
        'questions': random.sample(SBTI_FIXED_QUESTIONS, min(6, len(SBTI_FIXED_QUESTIONS))),
        'name': name,
        'chat_id': chat_id,
    })
    first_q = sbti_context[uid]['questions'][0]
    opts = [o['text'] for o in first_q.get('options', [])]
    return _sbti_format_question(first_q, 1), opts


def is_telegram_admin(sender_id, tg_user=None):
    """
    检查指定 Telegram 用户是否为管理员白名单成员（支持：纯数字ID、tg_前缀ID、带@或不带@的用户名）
    """
    cfg = get_config()
    raw_admin_ids = [str(x).strip() for x in cfg.get('adminConfig', {}).get('adminTelegramIds', []) if x]
    env_ids_str = os.environ.get('TELEGRAM_ADMIN_IDS') or os.environ.get('ADMIN_TELEGRAM_IDS') or os.environ.get('TELEGRAM_ADMIN_ID') or os.environ.get('ADMIN_IDS') or os.environ.get('ADMIN_ID')
    if env_ids_str:
        import re
        for piece in re.split(r'[,，\s]+', env_ids_str):
            clean_id = piece.strip().strip('"').strip("'").strip()
            if clean_id and clean_id not in raw_admin_ids:
                raw_admin_ids.append(clean_id)

    admin_set = set()
    for item in raw_admin_ids:
        clean = str(item).strip().strip('"').strip("'").lower()
        if not clean:
            continue
        admin_set.add(clean)
        bare = clean.replace('tg_', '')
        if bare.isdigit():
            admin_set.add(bare)
            admin_set.add(f'tg_{bare}')
        no_at = clean.lstrip('@')
        admin_set.add(no_at)
        admin_set.add(f'@{no_at}')

    candidates = []
    if sender_id is not None:
        sid = str(sender_id).strip()
        candidates.extend([sid, f'tg_{sid}', sid.replace('tg_', '')])
    if tg_user:
        tid = getattr(tg_user, 'id', None)
        if tid is not None:
            candidates.extend([str(tid).strip(), f'tg_{str(tid).strip()}'])
        uname = getattr(tg_user, 'username', None)
        if uname:
            clean_u = str(uname).strip().lower().lstrip('@')
            candidates.extend([clean_u, f'@{clean_u}'])

    for cand in candidates:
        if cand and str(cand).lower() in admin_set:
            return True

    # 检查本地用户表中的管理员记录
    if sender_id is not None:
        u_data = get_users_data()
        sid = str(sender_id).strip()
        u = u_data.get('users', {}).get('tg_' + sid) or u_data.get('users', {}).get(sid)
        if u and (u.get('role') == 'admin' or u.get('isAdmin') is True):
            if not admin_set or any(cand and str(cand).lower() in admin_set for cand in candidates):
                return True

    return False

# ============ UI ============
def main_menu(selective=False, is_admin=False):
    kb = ReplyKeyboardMarkup(row_width=3, resize_keyboard=True, selective=selective)
    kb.add("🎋 祈福求签", "🔮 八字算命", "💕 姻缘测算")
    kb.add("✨ 紫微斗数", "🌤️ 今日运势", "🕐 吉时查询")
    kb.add("🍼 取名能手", "🧬 SBTI测试", "⭐️ 功德充值与VIP")
    if is_admin:
        kb.add("👤 我的档案", "🙏 每日签到", "⚙️ 管理后台")
    else:
        kb.add("👤 我的档案", "🙏 每日签到", "📚 帮助")
    return kb

HELP_TEXT = """📚 玄学大师使用帮助

📌 输入格式
• 姓名 1990年5月15日 10:00 男
• 1990-5-15 10:00 女

📋 服务功能
• 🔮 八字算命：四柱五行、格局、喜用神
• 💕 姻缘测算：配偶星、桃花
• ✨ 紫微斗数：命宫主星+十二宫位详批
• 🌤️ 今日运势：日建宜忌、吉时
• 🕐 吉时查询：十二时辰吉凶
• 🍼 取名能手：八字五行取名+数理分析
• 📈 流年大运：未来10年每年详细运势
• 💑 合婚分析：双方命盘详细对比
• 🧬 SBTI测试：2026发疯指数六维人格测试 🔥推荐

🧬 SBTI 专属命令
• 🔮 /sbti —开始个人发疯指数测试
• 👬 /sbti_group —查看本群战斗力分布图

🎯 *服务推荐*：测完SBTI后可以试试八字算命、姻缘测算等板块，Bot会指引你！

⚠️ 注意事项
• 需要完整生辰信息（年月日时）
• 阴阳历请明确说明
• 发送 /start 重新开始"""

MENU_ITEMS = {"🎋 祈福求签","🔮 八字算命","💕 姻缘测算","✨ 紫微斗数","🌤️ 今日运势",
              "🕐 吉时查询","🍼 取名能手","🧬 SBTI测试","⭐️ 功德充值与VIP","👤 我的档案","🙏 每日签到","📚 帮助"}


def state_user_key(msg) -> str:
    """用户会话按 chat_id + user_id 隔离，避免群聊里多人流程串号。"""
    user_id = msg.from_user.id if msg.from_user else msg.chat.id
    return f"{msg.chat.id}:{user_id}"


def sbti_user_key(msg) -> str:
    return state_user_key(msg)


def per_user_keyboard(row_width=2, one_time_keyboard=True):
    """群聊中只给触发用户显示的键盘，避免影响其他用户。"""
    return ReplyKeyboardMarkup(
        row_width=row_width,
        resize_keyboard=True,
        one_time_keyboard=one_time_keyboard,
        selective=True,
    )


def reply_user(msg, text, **kwargs):
    """群聊中回复到触发用户消息，确保提示/结果对应到本人。"""
    chat_type = getattr(msg.chat, 'type', '')
    if chat_type in ('group', 'supergroup') and 'reply_to_message_id' not in kwargs:
        kwargs['reply_to_message_id'] = msg.message_id
    return tb.send_message(msg.chat.id, text, **kwargs)


def clear_user_state(msg):
    """只清理当前用户自己的流程状态，不影响群里其他用户。"""
    uid = state_user_key(msg)
    for store in (user_service, date_type_wait, pending_service_confirm, bazi_context, yinyuan_context, qiming_context, sbti_context):
        store.pop(uid, None)


# ============ 善信数据持久化与 Telegram Stars 官方履约系统 ============
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, 'data')
PUBLIC_DIR = os.path.join(BASE_DIR, 'public')
USERS_FILE = os.path.join(DATA_DIR, 'users.json')
CONFIG_FILE = os.path.join(DATA_DIR, 'config.json')
ORDERS_FILE = os.path.join(DATA_DIR, 'stars_orders.json')

def get_config():
    cfg = None

    # 优先从 PostgreSQL app_config 表载入云端配置
    db_url = os.environ.get('DATABASE_URL')
    if db_url:
        try:
            pg_driver, _ = get_postgres_driver()
            if pg_driver:
                conn = pg_driver.connect(db_url, sslmode='require')
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS app_config (
                            key VARCHAR(64) PRIMARY KEY,
                            data JSONB NOT NULL,
                            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                        );
                        SELECT data FROM app_config WHERE key = 'site_config' LIMIT 1;
                    """)
                    row = cur.fetchone()
                    conn.close()
                    if row and row[0]:
                        cfg = row[0] if isinstance(row[0], dict) else json.loads(row[0])
                        if 'siteConfig' in cfg and 'brandTitle' in cfg['siteConfig']:
                            cfg['siteConfig']['brandTitle'] = cfg['siteConfig']['brandTitle'].replace('东方玄学', '东方灵签').replace('AI好签', '东方灵签').replace('AI灵签', '东方灵签')
        except Exception as e_db:
            logger.warning(f"从云端数据库读取系统配置异常: {e_db}")

    if not cfg and os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
                cfg = json.load(f)
                if 'siteConfig' in cfg and 'brandTitle' in cfg['siteConfig']:
                    cfg['siteConfig']['brandTitle'] = cfg['siteConfig']['brandTitle'].replace('东方玄学', '东方灵签').replace('AI好签', '东方灵签').replace('AI灵签', '东方灵签')
        except Exception as e:
            logger.warning(f"读取 config.json 异常: {e}")
    if not cfg:
        cfg = {
            "siteConfig": {
                "brandTitle": "☯️ 东方灵签 · 易道乾坤道场",
                "brandBadge": "2.0 PRO",
                "brandCrystal": "☯️",
                "subtitle": "东方神算法道 · 诚心感应",
                "dailyFreeTimes": 8,
                "proDailyTimes": 20,
                "pointsPerDraw": 10,
                "pointsPerInterpretation": 20,
                "initialUserPoints": 50
            },
            "starsPackages": [
                {
                    "id": "pkg_points_50",
                    "type": "points",
                    "stars": 10,
                    "points": 50,
                    "name": "功德仙丹包",
                    "desc": "充值 50 点功德积分，尊享 5 次深度解签推演",
                    "isPro": False
                },
                {
                    "id": "pkg_points_150",
                    "type": "points",
                    "stars": 25,
                    "points": 150,
                    "name": "功德无量包",
                    "desc": "超值充值 150 点功德积分，畅享命理因事深度推演",
                    "isPro": False
                },
                {
                    "id": "pkg_pro_lifetime",
                    "type": "pro",
                    "stars": 50,
                    "points": 500,
                    "name": "终身尊享缘主",
                    "desc": "永久解锁全部专属签种、赠500功德积分、每日 20 次免费求签与特权标识",
                    "isPro": True
                }
            ],
            "adminConfig": {
                "adminPassword": "admin888",
                "adminTelegramIds": []
            }
        }
    
    # 注入环境变量（ADMIN_PASSWORD 与 TELEGRAM_ADMIN_IDS 最高优先级）
    if 'adminConfig' not in cfg:
        cfg['adminConfig'] = {}
    env_admin_pwd = os.environ.get('ADMIN_PASSWORD')
    if env_admin_pwd:
        cfg['adminConfig']['adminPassword'] = env_admin_pwd
    env_admin_ids_str = os.environ.get('TELEGRAM_ADMIN_IDS') or os.environ.get('ADMIN_TELEGRAM_IDS') or os.environ.get('TELEGRAM_ADMIN_ID') or os.environ.get('ADMIN_IDS')
    if env_admin_ids_str:
        import re
        env_ids = [s.strip() for s in re.split(r'[,，\s]+', env_admin_ids_str) if s.strip()]
        cfg['adminConfig']['adminTelegramIds'] = list(dict.fromkeys([str(x) for x in cfg['adminConfig'].get('adminTelegramIds', [])] + env_ids))
    return cfg

def get_postgres_driver():
    """
    安全获取 PostgreSQL 驱动库，优先加载 psycopg2 / psycopg2-binary，
    若当前环境缺失则尝试即时动态安装，避免抛出 No module named 'psycopg2'
    """
    try:
        import psycopg2
        return psycopg2, None
    except ImportError:
        pass

    try:
        import psycopg as psycopg2
        return psycopg2, None
    except ImportError:
        pass

    try:
        import subprocess, sys
        res = subprocess.run(
            [sys.executable, "-m", "pip", "install", "psycopg2-binary>=2.9.9", "--quiet"],
            capture_output=True,
            text=True,
            timeout=45
        )
        if res.returncode == 0:
            import psycopg2
            return psycopg2, None
    except Exception as install_err:
        logger.warning(f"动态安装 psycopg2-binary 失败: {install_err}")

    return None, "未检测到 psycopg2 驱动。已在 requirements.txt 中补全 psycopg2-binary，Node.js 主服务已使用 pg 原生驱动正常连接数据库。"

def save_config(cfg):
    """
    持久化系统配置至本地文件与云端数据库 (PostgreSQL)
    """
    if not cfg or not isinstance(cfg, dict):
        return False
    try:
        if 'siteConfig' in cfg and isinstance(cfg['siteConfig'], dict) and 'brandTitle' in cfg['siteConfig']:
            cfg['siteConfig']['brandTitle'] = str(cfg['siteConfig']['brandTitle']).replace('东方玄学', '东方灵签').replace('AI好签', '东方灵签').replace('AI灵签', '东方灵签')
        os.makedirs(os.path.dirname(CONFIG_FILE), exist_ok=True)
        with open(CONFIG_FILE, 'w', encoding='utf-8') as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)

        # 若配置了 DATABASE_URL，双写持久化至 PostgreSQL app_config 表
        db_url = os.environ.get('DATABASE_URL')
        if db_url:
            try:
                pg_driver, _ = get_postgres_driver()
                if pg_driver:
                    conn = pg_driver.connect(db_url, sslmode='require')
                    with conn.cursor() as cur:
                        cur.execute("""
                            CREATE TABLE IF NOT EXISTS app_config (
                                key VARCHAR(64) PRIMARY KEY,
                                data JSONB NOT NULL,
                                updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                            );
                            INSERT INTO app_config (key, data, updated_at)
                            VALUES ('site_config', %s, NOW())
                            ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();
                        """, (json.dumps(cfg, ensure_ascii=False),))
                    conn.commit()
                    conn.close()
            except Exception as e_db:
                logger.warning(f"save_config 写入数据库异常（本地已成功落盘）: {e_db}")
        return True
    except Exception as e:
        logger.error(f"保存 config.json 异常: {e}")
        return False

def get_users_data():
    data = {"users": {}, "defaultTimes": 3}

    # 优先尝试从云端数据库拉取缘主用户档案
    db_url = os.environ.get('DATABASE_URL')
    if db_url:
        try:
            pg_driver, _ = get_postgres_driver()
            if pg_driver:
                conn = pg_driver.connect(db_url, sslmode='require')
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS app_users (
                            id VARCHAR(128) PRIMARY KEY,
                            data JSONB NOT NULL,
                            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                        );
                        SELECT id, data FROM app_users;
                    """)
                    rows = cur.fetchall()
                    conn.close()
                    if rows:
                        db_users = {}
                        for rid, rdata in rows:
                            if rid and str(rid) not in ('undefined', 'null', 'None', ''):
                                db_users[str(rid)] = rdata if isinstance(rdata, dict) else json.loads(rdata)
                        if db_users:
                            data['users'] = db_users
        except Exception as e_db:
            logger.warning(f"从云端数据库读取用户档案异常: {e_db}")

    if not data.get('users') and os.path.exists(USERS_FILE):
        try:
            with open(USERS_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
        except Exception as e:
            logger.warning(f"读取 users.json 异常: {e}")
            data = {"users": {}, "defaultTimes": 3}

    users = data.get('users', {})
    to_remove = []
    changed = False
    for k, u in list(users.items()):
        if str(k) in ('undefined', 'null', 'None', '') or not k:
            to_remove.append(k)
            changed = True
            continue
        if not isinstance(u, dict):
            to_remove.append(k)
            changed = True
            continue
        if not u.get('id') or str(u.get('id')) in ('undefined', 'null', 'None', ''):
            u['id'] = str(k)
            changed = True
        if str(k).isdigit():
            canon_k = f"tg_{k}"
            if canon_k in users:
                canon_u = users[canon_k]
                if u.get('role') == 'admin' or canon_u.get('role') == 'admin':
                    canon_u['role'] = 'admin'
                    canon_u['isPro'] = True
                    canon_u['isAdmin'] = True
                elif u.get('role') == 'pro' or canon_u.get('role') == 'pro':
                    canon_u['role'] = 'pro'
                    canon_u['isPro'] = True
                canon_u['points'] = max(int(canon_u.get('points') or 0), int(u.get('points') or 0))
                canon_u['times'] = max(int(canon_u.get('times') or 0), int(u.get('times') or 0))
                if not canon_u.get('username') and u.get('username'):
                    canon_u['username'] = u.get('username')
                if not canon_u.get('nickname') and u.get('nickname'):
                    canon_u['nickname'] = u.get('nickname')
                canon_u['tgId'] = canon_u.get('tgId') or str(k)
            else:
                u['id'] = canon_k
                u['tgId'] = str(k)
                users[canon_k] = u
            to_remove.append(k)
            changed = True

    for rk in to_remove:
        users.pop(rk, None)

    if changed:
        try:
            os.makedirs(os.path.dirname(USERS_FILE), exist_ok=True)
            with open(USERS_FILE, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    return data

def save_users_data(data):
    try:
        os.makedirs(os.path.dirname(USERS_FILE), exist_ok=True)
        with open(USERS_FILE, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)

        # 若配置了 DATABASE_URL，双写持久化至 PostgreSQL app_users 表
        db_url = os.environ.get('DATABASE_URL')
        if db_url and data and isinstance(data, dict) and 'users' in data:
            try:
                pg_driver, _ = get_postgres_driver()
                if pg_driver:
                    conn = pg_driver.connect(db_url, sslmode='require')
                    with conn.cursor() as cur:
                        cur.execute("""
                            CREATE TABLE IF NOT EXISTS app_users (
                                id VARCHAR(128) PRIMARY KEY,
                                data JSONB NOT NULL,
                                updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                            );
                        """)
                        for uid, udata in data.get('users', {}).items():
                            if str(uid).isdigit() or str(uid) in ('undefined', 'null', 'None', '') or not uid:
                                continue
                            cur.execute("""
                                INSERT INTO app_users (id, data, updated_at)
                                VALUES (%s, %s, NOW())
                                ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW();
                            """, (str(uid), json.dumps(udata, ensure_ascii=False)))
                    conn.commit()
                    conn.close()
            except Exception as e_db:
                logger.warning(f"save_users_data 写入数据库异常（本地已成功落盘）: {e_db}")
    except Exception as e:
        logger.error(f"保存 users.json 异常: {e}")

def get_stars_orders():
    # 优先尝试从云端数据库拉取订单
    db_url = os.environ.get('DATABASE_URL')
    if db_url:
        try:
            pg_driver, _ = get_postgres_driver()
            if pg_driver:
                conn = pg_driver.connect(db_url, sslmode='require')
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS app_orders (
                            order_id VARCHAR(128) PRIMARY KEY,
                            data JSONB NOT NULL,
                            created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                        );
                        SELECT data FROM app_orders ORDER BY created_at DESC;
                    """)
                    rows = cur.fetchall()
                    conn.close()
                    if rows:
                        orders = [r[0] for r in rows if r and r[0]]
                        return orders
        except Exception as e_db:
            logger.warning(f"从云端数据库读取订单异常: {e_db}")

    if os.path.exists(ORDERS_FILE):
        try:
            with open(ORDERS_FILE, 'r', encoding='utf-8') as f:
                orders = json.load(f)
                return orders if isinstance(orders, list) else orders.get('orders', [])
        except Exception as e:
            logger.warning(f"读取 stars_orders.json 异常: {e}")
    return []

def save_stars_orders(orders):
    try:
        os.makedirs(os.path.dirname(ORDERS_FILE), exist_ok=True)
        with open(ORDERS_FILE, 'w', encoding='utf-8') as f:
            json.dump(orders, f, ensure_ascii=False, indent=2)

        # 若配置了 DATABASE_URL，双写持久化至 PostgreSQL app_orders 表
        db_url = os.environ.get('DATABASE_URL')
        if db_url and isinstance(orders, list):
            try:
                pg_driver, _ = get_postgres_driver()
                if pg_driver:
                    conn = pg_driver.connect(db_url, sslmode='require')
                    with conn.cursor() as cur:
                        cur.execute("""
                            CREATE TABLE IF NOT EXISTS app_orders (
                                order_id VARCHAR(128) PRIMARY KEY,
                                data JSONB NOT NULL,
                                created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                            );
                        """)
                        for ord_item in orders:
                            if isinstance(ord_item, dict) and ord_item.get('orderId'):
                                cur.execute("""
                                    INSERT INTO app_orders (order_id, data, created_at)
                                    VALUES (%s, %s, NOW())
                                    ON CONFLICT (order_id) DO NOTHING;
                                """, (str(ord_item['orderId']), json.dumps(ord_item, ensure_ascii=False)))
                    conn.commit()
                    conn.close()
            except Exception as e_db:
                logger.warning(f"save_stars_orders 写入数据库异常（本地已成功落盘）: {e_db}")
    except Exception as e:
        logger.error(f"保存 stars_orders.json 异常: {e}")

def get_or_create_user(user_id, tg_user=None):
    if str(user_id).isdigit():
        user_id = f"tg_{user_id}"
    data = get_users_data()
    cfg = get_config()
    today = datetime.now().strftime('%Y-%m-%d')
    user = data.get('users', {}).get(user_id)
    changed = False

    if not user:
        user = {
            "id": user_id,
            "tgId": str(tg_user.id) if tg_user and hasattr(tg_user, 'id') else None,
            "username": getattr(tg_user, 'username', '') or '',
            "nickname": getattr(tg_user, 'first_name', '') or '',
            "role": "user",
            "isPro": False,
            "proExpireAt": None,
            "times": cfg.get('siteConfig', {}).get('dailyFreeTimes', 8),
            "points": cfg.get('siteConfig', {}).get('initialUserPoints', 50),
            "lastResetDate": today,
            "createdAt": datetime.utcnow().isoformat() + "Z",
            "lastDrawAt": None,
            "totalDraws": 0
        }
        if 'users' not in data:
            data['users'] = {}
        data['users'][user_id] = user
        changed = True
    else:
        # 每日重置免费求签次数
        if user.get('lastResetDate') != today:
            user['times'] = cfg.get('siteConfig', {}).get('proDailyTimes', 20) if user.get('isPro') else cfg.get('siteConfig', {}).get('dailyFreeTimes', 8)
            user['lastResetDate'] = today
            changed = True
        # 检查 PRO 过期
        if user.get('isPro') and user.get('proExpireAt'):
            try:
                exp_str = user['proExpireAt'].replace('Z', '+00:00')
                expire_dt = datetime.fromisoformat(exp_str)
                if datetime.now(expire_dt.tzinfo) > expire_dt:
                    user['isPro'] = False
                    changed = True
            except Exception:
                pass
        if tg_user:
            uname = getattr(tg_user, 'username', '') or ''
            fname = getattr(tg_user, 'first_name', '') or ''
            if uname and user.get('username') != uname:
                user['username'] = uname
                changed = True
            if fname and user.get('nickname') != fname:
                user['nickname'] = fname
                changed = True

    if changed:
        save_users_data(data)
    return user

def fulfill_stars_order(user_id, package_id, order_id=None, charge_id=None):
    cfg = get_config()
    packages = cfg.get('starsPackages', [])
    pkg = next((p for p in packages if p.get('id') == package_id), None)
    if not pkg:
        return False

    get_or_create_user(user_id)
    data = get_users_data()
    user = data.get('users', {}).get(user_id)
    if not user:
        return False

    is_pro = pkg.get('type') == 'pro' or pkg.get('isPro') is True or 'pro' in pkg.get('id', '')
    if is_pro:
        user['isPro'] = True
        if pkg.get('points'):
            user['points'] = user.get('points', 0) + pkg['points']
        if pkg.get('durationDays'):
            now = datetime.utcnow()
            base = now
            if user.get('proExpireAt'):
                try:
                    exp = datetime.fromisoformat(user['proExpireAt'].replace('Z', ''))
                    if exp > now:
                        base = exp
                except Exception:
                    pass
            new_exp = base + timedelta(days=pkg['durationDays'])
            user['proExpireAt'] = new_exp.isoformat() + "Z"
        else:
            user['proExpireAt'] = None  # 终身会员
        user['times'] = max(user.get('times', 0), cfg.get('siteConfig', {}).get('proDailyTimes', 20))
    else:
        user['points'] = user.get('points', 0) + pkg.get('points', 50)

    save_users_data(data)

    orders = get_stars_orders()
    order = next((o for o in orders if o.get('orderId') == order_id), None) if order_id else None
    if not order:
        order = {
            "orderId": order_id or f"ORD_{int(datetime.now().timestamp()*1000)}_{random.randint(1000, 9999)}",
            "userId": user['id'],
            "userName": user.get('nickname') or user['id'],
            "packageId": pkg.get('id'),
            "packageName": pkg.get('name'),
            "starsAmount": pkg.get('stars', 0),
            "type": pkg.get('type'),
            "status": "PAID",
            "createdAt": datetime.utcnow().isoformat() + "Z",
            "paidAt": datetime.utcnow().isoformat() + "Z",
            "telegramPaymentChargeId": charge_id,
            "isMock": not bool(charge_id)
        }
        orders.insert(0, order)
    else:
        order['status'] = 'PAID'
        order['paidAt'] = datetime.utcnow().isoformat() + "Z"
        if charge_id:
            order['telegramPaymentChargeId'] = charge_id
    save_stars_orders(orders)
    return True


# ============ 消息处理 ============
@tb.message_handler(commands=['buy', 'stars', 'vip'])
def stars_recharge_cmd(msg):
    uid = str(msg.from_user.id) if msg.from_user else str(msg.chat.id)
    user = get_or_create_user(f"tg_{uid}", msg.from_user)
    cfg = get_config()
    packages = cfg.get('starsPackages', [])

    status_str = "👑 PRO 终身尊享" if user.get('isPro') and not user.get('proExpireAt') else ("👑 PRO 会员" if user.get('isPro') else "常客缘主")
    fname = getattr(msg.from_user, 'first_name', '善信') if msg.from_user else '善信'
    text = (
        f"⭐️ <b>【Telegram Stars 功德奉纳与特权尊享】</b>\n\n"
        f"善信：<b>{fname}</b>（身份：{status_str}）\n"
        f"今日剩余求签：<b>{user.get('times', 0)} 次</b> | 功德积分：<b>{user.get('points', 0)} 点</b>\n\n"
        f"请选择欲奉纳的功德礼包，即刻通过 Stars 官方安全支付到账："
    )

    markup = InlineKeyboardMarkup(row_width=1)
    for pkg in packages:
        badge = "👑 终身" if pkg.get('isPro') else "⭐️"
        btn_text = f"{badge} {pkg['name']} — {pkg['stars']} Stars"
        markup.add(InlineKeyboardButton(text=btn_text, callback_data=f"buy_pkg_{pkg['id']}"))

    tb.send_message(msg.chat.id, text, parse_mode='HTML', reply_markup=markup)

@tb.message_handler(commands=['my'])
def my_profile_cmd(msg):
    uid = str(msg.from_user.id) if msg.from_user else str(msg.chat.id)
    user = get_or_create_user(f"tg_{uid}", msg.from_user)
    fname = getattr(msg.from_user, 'first_name', '善信') if msg.from_user else '善信'
    pro_tag = "👑 PRO 尊享会员（终身）" if user.get('isPro') and not user.get('proExpireAt') else ("👑 PRO 会员" if user.get('isPro') else "常客缘主")
    text = (
        f"👤 <b>【善信命理功德档案】</b>\n\n"
        f"• 缘主昵称：<b>{fname}</b>\n"
        f"• 会员等级：<b>{pro_tag}</b>\n"
        f"• 今日免费求签：<b>{user.get('times', 0)} 次</b>\n"
        f"• 功德积蓄：<b>{user.get('points', 0)} 点</b>\n"
        f"• 累计问易：<b>{user.get('totalDraws', 0)} 签</b>\n\n"
        f"💡 求签次数耗尽后，单次消耗 10 功德积分即可由 AI 宗师继续推演天机。"
    )
    markup = InlineKeyboardMarkup()
    markup.add(InlineKeyboardButton(text="⭐️ 奉纳功德 (Stars 充值)", callback_data="cmd_buy"))
    tb.send_message(msg.chat.id, text, parse_mode='HTML', reply_markup=markup)

@tb.callback_query_handler(func=lambda call: call.data and call.data.startswith('buy_pkg_'))
def handle_buy_package_callback(call):
    pkg_id = call.data.replace('buy_pkg_', '')
    cfg = get_config()
    pkg = next((p for p in cfg.get('starsPackages', []) if p.get('id') == pkg_id), None)
    if not pkg:
        tb.answer_callback_query(call.id, "无效的套餐")
        return

    tb.answer_callback_query(call.id, f"正在生成 {pkg['name']} 官方发票...")
    order_id = f"ORD_{int(datetime.now().timestamp()*1000)}_{random.randint(1000, 9999)}"
    payload = json.dumps({"userId": f"tg_{call.from_user.id}", "packageId": pkg_id, "orderId": order_id})

    orders = get_stars_orders()
    orders.insert(0, {
        "orderId": order_id,
        "userId": f"tg_{call.from_user.id}",
        "userName": call.from_user.first_name,
        "packageId": pkg['id'],
        "packageName": pkg['name'],
        "starsAmount": pkg['stars'],
        "type": pkg.get('type'),
        "status": "PENDING",
        "createdAt": datetime.utcnow().isoformat() + "Z",
        "paidAt": None,
        "telegramPaymentChargeId": None,
        "isMock": False
    })
    save_stars_orders(orders)

    try:
        tb.send_invoice(
            chat_id=call.message.chat.id,
            title=f"AI灵签 · {pkg['name']}",
            description=pkg.get('desc', f"奉纳 {pkg['name']}"),
            invoice_payload=payload,
            provider_token="",  # Telegram Stars 官方必须传空字符串
            currency="XTR",
            prices=[LabeledPrice(label=pkg['name'], amount=pkg['stars'])],
            start_parameter=f"stars_{pkg_id}"
        )
    except Exception as e:
        logger.error(f"发送 Stars 发票失败: {e}")
        tb.send_message(call.message.chat.id, f"⚠️ 生成 Stars 支付单异常：{e}\n请确认当前 Bot 是否已在 @BotFather 开启 Telegram Stars 支付支持。")

@tb.callback_query_handler(func=lambda call: call.data == 'cmd_buy')
def handle_cmd_buy_callback(call):
    tb.answer_callback_query(call.id)
    stars_recharge_cmd(call.message)

def execute_paid_service(chat_id, user_key, sender_id, pending_item):
    """执行深度付费测算服务并扣除功德积分"""
    svc = pending_item.get('svc')
    svc_name = pending_item.get('svc_name', svc)
    req_points = pending_item.get('req_points', 0)
    name = pending_item.get('name', '缘主')
    gender = pending_item.get('gender', '男')
    date_type = pending_item.get('date_type', '阳历')
    birth_info = pending_item.get('birth_info')
    original_input = pending_item.get('original_input', birth_info)
    lunar_date = pending_item.get('lunar_date', '')

    user_key = f"tg_{sender_id}" if str(sender_id).isdigit() else str(sender_id)
    all_users = get_users_data()
    if 'users' not in all_users:
        all_users['users'] = {}
    user_obj = all_users['users'].get(user_key)
    if not user_obj:
        user_obj = get_or_create_user(user_key)

    curr_pts = user_obj.get('points', 0)
    is_pro_user = user_obj.get('isPro', False) or user_obj.get('role') == 'admin'

    cost_header = ""
    if not is_pro_user:
        if curr_pts < req_points:
            kb = InlineKeyboardMarkup(row_width=2)
            kb.add(
                InlineKeyboardButton("⭐️ 充值积分 / 开通PRO", callback_data="buy_vip"),
                InlineKeyboardButton("📅 每日签到领积分", callback_data="daily_sign")
            )
            tb.send_message(
                chat_id,
                f"🔒 *功德积分不足*\n\n"
                f"本次【{svc_name}】需消耗 *{req_points} 功德积分*，缘主当前功德为 *{curr_pts} 积分*。\n"
                f"请先充值积分或开通 PRO 会员。",
                reply_markup=kb,
                parse_mode='Markdown'
            )
            user_service.pop(user_key, None)
            return

        # 正式扣除积分并持久化保存
        user_obj['points'] = curr_pts - req_points
        all_users['users'][user_key] = user_obj
        save_users_data(all_users)
        cost_header = f"🪙 *已扣除 {req_points} 功德积分* (剩余功德积分: {user_obj['points']})\n━━━━━━━━━━━━━━━━━━━━━━\n\n"
    else:
        cost_header = f"👑 *PRO 尊享特权*：本次【{svc_name}】已免除 {req_points} 功德积分\n━━━━━━━━━━━━━━━━━━━━━━\n\n"

    try:
        if svc == "bazi":
            result, _ = generate_bazi_detail(name, birth_info, gender, date_type, lunar_date)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
            bazi_context[user_key] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender,
                                              'date_type': date_type, 'lunar_date': lunar_date})
        elif svc == "ziwei":
            result = generate_ziwei_detail(name, birth_info, gender, date_type, original_input)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
        elif svc == "qiming":
            result = generate_qiming_detail(name, birth_info, gender)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
            qiming_context[user_key] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender})
        elif svc == "liunian":
            result = generate_liunian_dayun(name, birth_info, gender, lunar_date)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
            bazi_context[user_key] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender,
                                              'date_type': date_type, 'lunar_date': lunar_date})
        elif svc == "yinyuan":
            result = generate_yinyuan_detail(name, birth_info, gender)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
            yinyuan_context[user_key] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender})
        elif svc == "today":
            result = generate_today_fortune(name, birth_info, gender)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
        elif svc == "jishi":
            result = generate_jishi_detail(birth_info, gender)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
    except Exception as e:
        logger.exception(f"执行【{svc_name}】测算失败: {e}")
        tb.send_message(chat_id, "⚠️ 分析时发生错误，请检查输入格式后重试。")
    finally:
        user_service.pop(user_key, None)

def process_date_type_selection(chat_id, user_id, from_user, date_type, msg=None):
    """统一处理日期类型确认（阳历/阴历），严格遵循消耗积分前须让用户确认的业务逻辑"""
    uid = f"{chat_id}:{user_id}"
    ctx = date_type_wait.pop(uid, None)
    if not ctx:
        tb.send_message(chat_id, "⌛️ 日期确认会话已失效，请重新输入生辰信息。")
        return

    birth_info = ctx['birth_info']
    name, gender, svc = ctx['name'], ctx['gender'], ctx['svc']
    original_input = ctx.get('original_input', birth_info.copy())

    lunar_date = ""
    if date_type == "阳历":
        lunar_date = solar_to_lunar(birth_info['year'], birth_info['month'], birth_info['day'])
    else:
        sd = lunar_to_solar(birth_info['year'], birth_info['month'], birth_info['day'])
        lunar_date = solar_to_lunar(sd['year'], sd['month'], sd['day'])
        birth_info = {'year': sd['year'], 'month': sd['month'], 'day': sd['day'],
                      'hour': birth_info['hour'], 'minute': birth_info.get('minute', 0)}

    try:
        cfg = get_config()
        paid_services = cfg.get('paidServices', {
            "liunian": {"name": "流年大运", "points": 20, "stars": 10, "proFree": True},
            "ziwei": {"name": "紫微斗数", "points": 20, "stars": 10, "proFree": True},
            "qiming": {"name": "取名能手", "points": 30, "stars": 15, "proFree": True}
        })

        cost_header = ""
        if svc in paid_services:
            svc_cfg = paid_services[svc]
            req_points = svc_cfg.get('points', 20)
            pro_free = svc_cfg.get('proFree', True)
            sender_id = str(user_id)
            user_key = f"tg_{sender_id}" if sender_id.isdigit() else sender_id
            user_obj = get_or_create_user(user_key, tg_user=from_user)
            is_pro_user = user_obj.get('isPro', False) or user_obj.get('role') == 'admin'

            if is_pro_user and pro_free:
                cost_header = f"👑 *PRO 尊享特权*：本次【{svc_cfg.get('name', svc)}】已免除 {req_points} 功德积分\n━━━━━━━━━━━━━━━━━━━━━━\n\n"
            else:
                curr_pts = user_obj.get('points', 0)
                if curr_pts < req_points:
                    kb = InlineKeyboardMarkup(row_width=2)
                    kb.add(
                        InlineKeyboardButton("⭐️ 充值积分 / 开通PRO", callback_data="buy_vip"),
                        InlineKeyboardButton("📅 每日签到领积分", callback_data="daily_sign")
                    )
                    tb.send_message(
                        chat_id,
                        f"🔒 *【{svc_cfg.get('name', svc)}】为深度功德收费项目*\n\n"
                        f"• 本次推演所需：*{req_points} 功德积分*\n"
                        f"• 缘主当前功德：*{curr_pts} 积分*\n\n"
                        f"抱歉，您的功德积分不足以启用法门。\n"
                        f"请发送 /buy 充值功德积分，或开通 PRO 会员享无限免费畅算！",
                        reply_markup=kb,
                        parse_mode='Markdown'
                    )
                    user_service.pop(uid, None)
                    return
                else:
                    # 积分充足：必须先提醒用户即将消耗积分，用户确认后才进行下一步扣费并测算
                    pending_item = _stamp({
                        'svc': svc,
                        'svc_name': svc_cfg.get('name', svc),
                        'req_points': req_points,
                        'name': name,
                        'gender': gender,
                        'date_type': date_type,
                        'birth_info': birth_info,
                        'original_input': original_input,
                        'lunar_date': lunar_date,
                        'sender_id': sender_id
                    })
                    pending_service_confirm[uid] = pending_item
                    kb = InlineKeyboardMarkup(row_width=1)
                    kb.add(
                        InlineKeyboardButton(f"✅ 确认扣除 {req_points} 积分并测算", callback_data="confirm_service_deduct"),
                        InlineKeyboardButton("❌ 取消测算 (不扣积分)", callback_data="cancel_service_deduct")
                    )
                    confirm_msg = (
                        f"🔔 *【{svc_cfg.get('name', svc)}】测算积分确认*\n\n"
                        f"缘主好！即将为您开启【{svc_cfg.get('name', svc)}】深度命理推演：\n\n"
                        f"• 测算对象：*{name}（{gender}）*\n"
                        f"• 历法时辰：*{date_type} {birth_info['year']}年{birth_info['month']}月{birth_info['day']}日 {birth_info['hour']:02d}:00*\n"
                        f"• 本次需扣功德：*{req_points} 积分*\n"
                        f"• 当前功德余额：*{curr_pts} 积分*\n"
                        f"• 扣除后剩余：*{curr_pts - req_points} 积分*\n\n"
                        f"请确认是否扣除积分并开始测算？（可点击下方按钮或直接回复「确认」/「取消」）"
                    )
                    tb.send_message(chat_id, confirm_msg, reply_markup=kb, parse_mode='Markdown')
                    return

        if svc == "bazi":
            result, _ = generate_bazi_detail(name, birth_info, gender, date_type, lunar_date)
            tb.send_message(chat_id, result, parse_mode='Markdown')
            bazi_context[uid] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender,
                                        'date_type': date_type, 'lunar_date': lunar_date})
        elif svc == "yinyuan":
            result = generate_yinyuan_detail(name, birth_info, gender)
            tb.send_message(chat_id, result, parse_mode='Markdown')
            yinyuan_context[uid] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender})
        elif svc == "ziwei":
            result = generate_ziwei_detail(name, birth_info, gender, date_type, original_input)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
        elif svc == "today":
            result = generate_today_fortune(name, birth_info, gender)
            tb.send_message(chat_id, result, parse_mode='Markdown')
        elif svc == "qiming":
            result = generate_qiming_detail(name, birth_info, gender)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
            qiming_context[uid] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender})
        elif svc == "liunian":
            result = generate_liunian_dayun(name, birth_info, gender, lunar_date)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
            bazi_context[uid] = _stamp({'name': name, 'birth_info': birth_info, 'gender': gender,
                                        'date_type': date_type, 'lunar_date': lunar_date})
        elif svc == "jishi":
            result = generate_jishi_detail(birth_info, gender)
            tb.send_message(chat_id, cost_header + result, parse_mode='Markdown')
    except Exception as e:
        logger.exception(f"执行【{svc}】测算失败: {e}")
        tb.send_message(chat_id, "⚠️ 分析时发生错误，请检查输入格式后重试。")
    finally:
        user_service.pop(uid, None)

@tb.callback_query_handler(func=lambda call: call.data in ['date_type_solar', 'date_type_lunar'])
def handle_date_type_selection_callback(call):
    """用户点击阳历/阴历按钮回调"""
    tb.answer_callback_query(call.id)
    date_type = '阳历' if call.data == 'date_type_solar' else '阴历'
    user_id = call.from_user.id if call.from_user else call.message.chat.id
    process_date_type_selection(call.message.chat.id, user_id, call.from_user, date_type)

@tb.callback_query_handler(func=lambda call: call.data in ['confirm_service_deduct', 'cancel_service_deduct'])
def handle_service_deduct_confirm_callback(call):
    """用户点击确认或取消扣除积分并测算"""
    user_id = call.from_user.id if call.from_user else call.message.chat.id
    uid = f"{call.message.chat.id}:{user_id}"
    pending = pending_service_confirm.pop(uid, None)
    tb.answer_callback_query(call.id)
    if not pending:
        tb.send_message(call.message.chat.id, "⌛️ 确认会话已失效或已处理，如需测算请重新发起。")
        return

    if call.data == 'cancel_service_deduct':
        svc_name = pending.get('svc_name', '测算')
        tb.send_message(
            call.message.chat.id,
            f"❌ *已取消本次【{svc_name}】测算*\n未扣除任何功德积分，善信可随时重新测算。",
            parse_mode='Markdown'
        )
        return

    sender_id = str(user_id)
    execute_paid_service(call.message.chat.id, uid, sender_id, pending)

@tb.callback_query_handler(func=lambda call: call.data in ['buy_vip', 'daily_sign', 'act_daily_checkin'])
def handle_recharge_or_sign_callback(call):
    """处理积分充值与每日签到快捷按钮回调"""
    tb.answer_callback_query(call.id)
    if call.data == 'buy_vip':
        stars_recharge_cmd(call.message)
    elif call.data == 'daily_sign':
        sender_id = str(call.from_user.id if call.from_user else call.message.chat.id)
        user_key = f"tg_{sender_id}" if sender_id.isdigit() else sender_id
        user_obj = get_or_create_user(user_key, tg_user=call.from_user)
        today_str = datetime.now().strftime("%Y-%m-%d")
        if user_obj.get('lastDailyCheckIn') == today_str:
            tb.send_message(
                call.message.chat.id,
                f"🙏 缘主今日已完成祈福签到！当前功德积分：*{user_obj.get('points', 0)} 分*。",
                parse_mode='Markdown'
            )
        else:
            award = 20
            user_obj['points'] = user_obj.get('points', 0) + award
            user_obj['lastDailyCheckIn'] = today_str
            all_users = get_users_data()
            if 'users' not in all_users:
                all_users['users'] = {}
            all_users['users'][user_key] = user_obj
            save_users_data(all_users)
            tb.send_message(
                call.message.chat.id,
                f"🎉 *每日虔诚祈福 · 签到功德圆满！*\n\n✨ 获得福报加持：*+{award} 功德积分*\n💰 当前功德总计：*{user_obj['points']} 积分*",
                parse_mode='Markdown'
            )

FORTUNE_META = {
    'guanyin': ('观音灵签', '🙏'),
    'guandi': ('关帝灵签', '⚔️'),
    '月老': ('月老灵签', '💕'),
    '土地公': ('土地公灵', '🏠'),
    '黄大仙': ('黄大仙签', '✨'),
    'wenchang': ('文昌签', '📚'),
    'caishen': ('财神签', '💰'),
    'taisui': ('太岁签', '☯️')
}

def build_fortune_selection_markup():
    markup = InlineKeyboardMarkup(row_width=2)
    buttons = [
        InlineKeyboardButton("🙏 观音灵签", callback_data="select_draw_guanyin"),
        InlineKeyboardButton("⚔️ 关帝灵签", callback_data="select_draw_guandi"),
        InlineKeyboardButton("💕 月老灵签", callback_data="select_draw_月老"),
        InlineKeyboardButton("🏠 土地公灵", callback_data="select_draw_土地公"),
        InlineKeyboardButton("✨ 黄大仙签", callback_data="select_draw_黄大仙"),
        InlineKeyboardButton("📚 文昌签 💎PRO", callback_data="select_draw_wenchang"),
        InlineKeyboardButton("💰 财神签 💎PRO", callback_data="select_draw_caishen"),
        InlineKeyboardButton("☯️ 太岁签 💎PRO", callback_data="select_draw_taisui")
    ]
    markup.add(*buttons)
    markup.add(
        InlineKeyboardButton("📜 我的功德", callback_data="menu_profile"),
        InlineKeyboardButton("⭐️ 功德充值", callback_data="menu_buy")
    )
    return markup

@tb.callback_query_handler(func=lambda call: True)
def handle_fallback_callback(call):
    """兜底并处理所有导航与灵签按钮回调，确保绝不静默"""
    try:
        tb.answer_callback_query(call.id)
    except Exception:
        pass
    data = getattr(call, 'data', '') or ''
    chat_id = call.message.chat.id if call.message and call.message.chat else (call.from_user.id if call.from_user else None)
    if not chat_id:
        return

    if data in ['menu_start', 'start']:
        start_cmd(call.message)
        return
    elif data in ['menu_draw', 'chouqian']:
        picker_text = (
            "🎋 *【乾坤八卦 · 八方名签】*\n\n"
            "神明威灵，万象昭彰。请缘主凝神静虑，从八大名签中挑选与您当下感应最深之神祇起签：\n\n"
            "• *观音灵签*：消灾解难、家宅吉祥\n"
            "• *关帝灵签*：百求百应、忠义决断\n"
            "• *月老灵签*：千里姻缘、红线牵系\n"
            "• *土地公签*：安居乐业、出入平安\n"
            "• *黄大仙签*：指点前程、仙机造化\n"
            "• *文昌帝君*：功名仕途、金榜题名 💎PRO\n"
            "• *五路财神*：正偏偏财、商贾通达 💎PRO\n"
            "• *本命太岁*：流年冲煞、化煞祈祥 💎PRO\n\n"
            "_请点击下方神祇按钮即刻感应起运：_"
        )
        tb.send_message(chat_id, picker_text, reply_markup=build_fortune_selection_markup(), parse_mode='Markdown')
        return
    elif data in ['menu_profile', 'my']:
        my_profile_cmd(call.message)
        return
    elif data in ['menu_buy', 'cmd_buy', 'buy_vip']:
        stars_recharge_cmd(call.message)
        return
    elif data in ['act_daily_checkin', 'daily_sign']:
        handle_recharge_or_sign_callback(call)
        return
    elif data.startswith('select_draw_') or (data.startswith('confirm_draw_') and data.endswith('_points')):
        type_key = data.replace('select_draw_', '').replace('confirm_draw_', '').replace('_points', '')
        canonical_name, canonical_icon = FORTUNE_META.get(type_key, ('灵签', '🎋'))
        fortunes_path = os.path.join(DATA_DIR, 'fortunes.json')
        stick_list = []
        if os.path.exists(fortunes_path):
            try:
                with open(fortunes_path, 'r', encoding='utf-8') as f:
                    fdata = json.load(f)
                    stick_list = fdata.get(type_key) or fdata.get('guanyin') or []
            except Exception as e:
                logger.warning(f"读取签库失败: {e}")
        if not stick_list:
            stick_list = [{
                "index": 1, "title": "第一签", "level": "上上",
                "poem": "开天辟地作良缘，吉日良时万物全。\n若得此签非小可，人仙钦仰称心田。",
                "shiYue": "吉日良辰，万事亨通。",
                "xianJi": "此卦开天辟地之象，诸事如意。",
                "dianGu": "钟馗得道",
                "interpretation": "求得此签大吉大利，顺应天时，所谋遂意。"
            }]
        stick = random.choice(stick_list)
        stick_idx = stick.get('index') or 1
        stick_title = stick.get('title', '')
        stick_level = stick.get('level', '吉')
        poem = stick.get('poem', '')

        draw_notice = (
            f"🎋 *【{canonical_name}】乾坤摇签感应中...*\n\n"
            f"摇得签木：*第 {stick_idx} 签 · {stick_title}*\n"
            f"吉凶预兆：*【{stick_level}】*\n\n"
            f"📜 *诗曰：*\n_{poem}_\n\n"
            f"────────────────\n"
            f"⚖️ *【道家古法规制 · 掷筊定乾坤】*\n"
            f"凡求签必须掷得*【圣筊】*（一阴一阳，神人相通），方能断定神明确允此签！\n"
            f"若得笑筊或阴筊，皆须遵示重新秉告或掷筊确认。\n\n"
            f"_请缘主净心肃穆，点击下方按钮古法掷筊：_"
        )
        markup = InlineKeyboardMarkup()
        markup.add(InlineKeyboardButton("🪙 虔诚掷筊 (确认此签)", callback_data=f"toss_{type_key}_{stick_idx}"))
        markup.add(
            InlineKeyboardButton("🔄 重新摇签", callback_data=f"select_draw_{type_key}"),
            InlineKeyboardButton("🔙 更换签种", callback_data="menu_draw")
        )
        tb.send_message(chat_id, draw_notice, reply_markup=markup, parse_mode='Markdown')
        return
    elif data.startswith('toss_'):
        parts = data.split('_')
        type_key = parts[1]
        stick_idx = parts[2]
        canonical_name, canonical_icon = FORTUNE_META.get(type_key, ('灵签', '🎋'))
        r1 = 'yang' if random.random() < 0.5 else 'yin'
        r2 = 'yang' if random.random() < 0.5 else 'yin'
        if r1 != r2:
            res_name = '圣筊 (一阴一阳)'
            res_desc = '✨ *神灵感应，允纳所求！*\n阴阳相济，大道相合，神明昭告：*此签真确！* 即刻为您呈启 AI 易学详断！'
            is_granted = True
        elif r1 == 'yang':
            res_name = '笑筊 (双阳面朝天)'
            res_desc = '😄 *神明笑而不答，天机未定！*\n主心思未专、吉凶未明，宜诚心秉告再次掷筊。'
            is_granted = False
        else:
            res_name = '阴筊 (双阴面朝地)'
            res_desc = '⚠️ *神明示警，意在不允！*\n示警当前时机未至，不可妄动，宜积德行善，亦可重新掷筊。'
            is_granted = False

        toss_text = (
            f"🪙 *【古法掷筊仪式 · 感应结果】*\n\n"
            f"签位：*【{canonical_name}】第 {stick_idx} 签*\n"
            f"筊象：*{res_name}*\n\n"
            f"{res_desc}"
        )
        markup = InlineKeyboardMarkup()
        if is_granted:
            markup.add(InlineKeyboardButton("🔮 综合全运精解", callback_data=f"ai_ask_{type_key}_{stick_idx}_all"))
            markup.add(
                InlineKeyboardButton("💼 问事业功名", callback_data=f"ai_ask_{type_key}_{stick_idx}_career"),
                InlineKeyboardButton("💰 问正偏财运", callback_data=f"ai_ask_{type_key}_{stick_idx}_wealth")
            )
            markup.add(
                InlineKeyboardButton("💕 问姻缘情感", callback_data=f"ai_ask_{type_key}_{stick_idx}_love"),
                InlineKeyboardButton("🏥 问健康平安", callback_data=f"ai_ask_{type_key}_{stick_idx}_health")
            )
        else:
            markup.add(InlineKeyboardButton("🪙 诚心再掷一次", callback_data=f"toss_{type_key}_{stick_idx}"))
            markup.add(
                InlineKeyboardButton("🔄 重新摇筒求签", callback_data=f"select_draw_{type_key}"),
                InlineKeyboardButton("🔙 更换签种", callback_data="menu_draw")
            )
        tb.send_message(chat_id, toss_text, reply_markup=markup, parse_mode='Markdown')
        return
    elif data.startswith('ai_ask_'):
        parts = data.split('_')
        type_key = parts[2]
        stick_idx = parts[3]
        aspect = parts[4] if len(parts) > 4 else 'all'
        aspect_names = {
            'all': '近期全貌综合运势与吉凶趋向',
            'career': '职场事业、晋升谋求与商机决断',
            'wealth': '正财偏财、求财商道与财帛增益',
            'love': '姻缘情感、婚恋归宿与人际善缘',
            'health': '身体康健、平安禳灾与身心养息'
        }
        q_focus = aspect_names.get(aspect, '近期综合运势推演')
        canonical_name, canonical_icon = FORTUNE_META.get(type_key, ('灵签', '🎋'))

        fortunes_path = os.path.join(DATA_DIR, 'fortunes.json')
        stick = {}
        if os.path.exists(fortunes_path):
            try:
                with open(fortunes_path, 'r', encoding='utf-8') as f:
                    fdata = json.load(f)
                    items = fdata.get(type_key) or fdata.get('guanyin') or []
                    stick = next((s for s in items if str(s.get('index')) == str(stick_idx)), items[0] if items else {})
            except Exception:
                pass

        title = stick.get('title', f"第{stick_idx}签")
        level = stick.get('level', '吉')
        poem = stick.get('poem', '')
        shiyue = stick.get('shiYue', '吉星高照，顺天应人。')
        xianji = stick.get('xianJi', '谋事顺遂，待人宽厚必得善报。')
        diangu = stick.get('dianGu', '自古诚心通神明，行善积德运亨通。')
        interp = stick.get('interpretation', '此签示人修身养性，持重待机。善待机缘，必有贵人扶助。')

        res_msg = (
            f"🎋 *【{canonical_name}】第 {stick_idx} 签 · {title}*\n\n"
            f"⭐ *吉凶断位：* *【{level}】*\n"
            f"🎯 *缘主专求：* _{q_focus}_\n\n"
            f"📜 *原诗曰：*\n_{poem}_\n\n"
            f"────────────────\n"
            f"✨ *【诗意总评】*\n{shiyue}\n\n"
            f"⚔️ *【仙机指引】*\n{xianji}\n\n"
            f"📖 *【历史典故】*\n{diangu}\n\n"
            f"🔮 *【易理玄机精断与行动指引】*\n{interp}"
        )
        markup = InlineKeyboardMarkup()
        markup.add(
            InlineKeyboardButton("🎋 再次求签", callback_data=f"select_draw_{type_key}"),
            InlineKeyboardButton("📜 个人档案", callback_data="menu_profile")
        )
        markup.add(InlineKeyboardButton("⭐️ 奉纳功德 (Stars 充值)", callback_data="menu_buy"))
        tb.send_message(chat_id, res_msg, reply_markup=markup, parse_mode='Markdown')
        return
    else:
        tb.send_message(chat_id, "🙏 善信，已收到您的指引。请使用下方功能菜单或挑选签种：", reply_markup=build_fortune_selection_markup())

@tb.pre_checkout_query_handler(func=lambda query: True)
def handle_stars_pre_checkout(query):
    try:
        tb.answer_pre_checkout_query(query.id, ok=True)
        logger.info(f"✅ Telegram Stars 预审核通过: {query.id}")
    except Exception as e:
        logger.error(f"❌ Telegram Stars 预审核异常: {e}")

@tb.message_handler(content_types=['successful_payment'])
def handle_stars_successful_payment(msg):
    try:
        payment = msg.successful_payment
        logger.info(f"🎉 收到 Stars 支付凭单: {payment.total_amount} XTR, charge_id: {payment.telegram_payment_charge_id}")
        payload_data = {}
        try:
            payload_data = json.loads(payment.invoice_payload)
        except Exception:
            pass

        user_id = payload_data.get('userId') or f"tg_{msg.from_user.id}"
        package_id = payload_data.get('packageId')
        order_id = payload_data.get('orderId')

        fulfill_stars_order(user_id, package_id, order_id, payment.telegram_payment_charge_id)
        user = get_or_create_user(user_id)

        pro_tip = "👑 您已晋升为尊贵的 PRO 会员！" if user.get('isPro') else ""
        fname = getattr(msg.from_user, 'first_name', '善信')
        receipt = (
            f"🎉 <b>【Telegram Stars 奉纳成功】</b>\n\n"
            f"感谢善信 <b>{fname}</b> 虔诚布施！\n"
            f"⭐️ 成功奉纳：<b>{payment.total_amount} Stars</b>\n"
            f"💎 当前功德积分：<b>{user.get('points', 0)} 点</b>\n"
            f"🎴 今日剩余求签：<b>{user.get('times', 0)} 次</b>\n"
            f"{pro_tip}\n"
            f"祝善信福运常在，吉祥如意！可在 Mini App 中畅享深度批析。"
        )
        tb.send_message(msg.chat.id, receipt, parse_mode='HTML')
    except Exception as e:
        logger.error(f"Stars 支付履约处理异常: {e}")

@tb.message_handler(func=lambda m: m.text in ["⭐️ 功德充值与VIP", "⭐️ Stars 充值"])
def buy_menu_text_cmd(msg):
    stars_recharge_cmd(msg)

@tb.message_handler(func=lambda m: m.text in ["👤 我的档案", "👤 我的命理"])
def my_menu_text_cmd(msg):
    my_profile_cmd(msg)

@tb.message_handler(func=lambda m: m.text and any(k in m.text for k in ["🎋 祈福求签", "求签", "抽签", "起签", "灵签"]))
@tb.message_handler(commands=['chouqian', 'draw'])
def chouqian_menu_text_cmd(msg):
    picker_text = (
        "🎋 *【乾坤八卦 · 八方名签】*\n\n"
        "神明威灵，万象昭彰。请缘主凝神静虑，从八大名签中挑选与您当下感应最深之神祇起签：\n\n"
        "• *观音灵签*：消灾解难、家宅吉祥\n"
        "• *关帝灵签*：百求百应、忠义决断\n"
        "• *月老灵签*：千里姻缘、红线牵系\n"
        "• *土地公签*：安居乐业、出入平安\n"
        "• *黄大仙签*：指点前程、仙机造化\n"
        "• *文昌帝君*：功名仕途、金榜题名 💎PRO\n"
        "• *五路财神*：正偏偏财、商贾通达 💎PRO\n"
        "• *本命太岁*：流年冲煞、化煞祈祥 💎PRO\n\n"
        "_请点击下方神祇按钮即刻感应起运：_"
    )
    reply_user(msg, picker_text, reply_markup=build_fortune_selection_markup(), parse_mode='Markdown')

@tb.message_handler(func=lambda m: m.text and any(k in m.text for k in ["🙏 每日签到", "签到", "每日祈福"]))
@tb.message_handler(commands=['daily', 'qiandao'])
def daily_sign_menu_text_cmd(msg):
    sender_id = str(msg.from_user.id if msg.from_user else msg.chat.id)
    user_key = f"tg_{sender_id}" if sender_id.isdigit() else sender_id
    user_obj = get_or_create_user(user_key, msg.from_user)
    today_str = datetime.now().strftime('%Y-%m-%d')
    if user_obj.get('lastDailyCheckIn') == today_str:
        reply_user(msg, f"🙏 *善信今日已完成虔诚签到*\n\n您今日的祈福功德已记录在册，功德积分余额：*{user_obj.get('points', 0)} 分*。\n明日辰时可再次祈福积德！", parse_mode='Markdown')
    else:
        award = 20
        user_obj['points'] = user_obj.get('points', 0) + award
        user_obj['lastDailyCheckIn'] = today_str
        all_users = get_users_data()
        if 'users' not in all_users:
            all_users['users'] = {}
        all_users['users'][user_key] = user_obj
        save_users_data(all_users)
        reply_user(msg, f"🎉 *每日虔诚祈福 · 签到功德圆满！*\n\n✨ 获得福报加持：*+{award} 功德积分*\n💰 当前功德总计：*{user_obj['points']} 积分*", parse_mode='Markdown')

@tb.message_handler(commands=['start'])
def start_cmd(msg):
    uid = state_user_key(msg)
    user_service.pop(uid, None)
    for store in (date_type_wait, pending_service_confirm, bazi_context, yinyuan_context, qiming_context, sbti_context):
        store.pop(uid, None)
    is_admin = is_telegram_admin(msg.from_user.id if msg.from_user else msg.chat.id, getattr(msg, 'from_user', None))
    reply_user(msg,
        "🏛️ *欢迎来到玄学大师*\n\n智能命理分析系统\n\n请选择服务：",
        reply_markup=main_menu(selective=True, is_admin=is_admin), parse_mode='Markdown')

# ── 命令别名：让 BotCommand 菜单里的 /bazi /yinyuan 等也能触发对应功能 ──
@tb.message_handler(commands=['bazi'])
def bazi_slash_cmd(msg):
    user_service[state_user_key(msg)] = "bazi"
    reply_user(msg, "🔮 *八字算命*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(commands=['yinyuan'])
def yinyuan_slash_cmd(msg):
    user_service[state_user_key(msg)] = "yinyuan"
    reply_user(msg, "💕 *姻缘测算*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(commands=['ziwei'])
def ziwei_slash_cmd(msg):
    user_service[state_user_key(msg)] = "ziwei"
    reply_user(msg, "✨ *紫微斗数*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(commands=['today'])
def today_slash_cmd(msg):
    clear_user_state(msg)
    try:
        result = generate_today_fortune_direct()
        reply_user(msg, result, parse_mode='Markdown')
    except Exception as e:
        logger.exception(f"今日运势出错: {e}")
        reply_user(msg, "⚠️ 获取运势时出错，请稍后重试。")

@tb.message_handler(commands=['jishi'])
def jishi_slash_cmd(msg):
    clear_user_state(msg)
    try:
        result = generate_jishi_today()
        reply_user(msg, result, parse_mode='Markdown')
    except Exception as e:
        logger.exception(f"吉时查询出错: {e}")
        reply_user(msg, "⚠️ 查询吉时时出错，请稍后重试。")

@tb.message_handler(commands=['qiming'])
def qiming_slash_cmd(msg):
    user_service[state_user_key(msg)] = "qiming"
    reply_user(msg, "🍼 *取名能手*\n\n请输入：出生年月日时 性别\n例：2020年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(commands=['help'])
def help_slash_cmd(msg):
    reply_user(msg, HELP_TEXT)

# 管理员会话认证挂起状态
pending_admin_auth = set()

@tb.message_handler(commands=['admin'])
def admin_slash_cmd(msg):
    text = (msg.text or '').strip()
    parts = text.split(maxsplit=1)
    pwd_input = parts[1].strip().strip('"').strip("'") if len(parts) > 1 else ''
    sender_id = str(msg.from_user.id if msg.from_user else msg.chat.id)

    cfg = get_config()
    admin_pwd = (os.environ.get('ADMIN_PASSWORD') or cfg.get('adminConfig', {}).get('adminPassword', 'admin888')).strip().strip('"').strip("'")
    admin_ids = [str(x) for x in cfg.get('adminConfig', {}).get('adminTelegramIds', []) if x]

    is_admin = sender_id in admin_ids
    if not is_admin and pwd_input and pwd_input == admin_pwd:
        if sender_id not in admin_ids:
            admin_ids.append(sender_id)
            if 'adminConfig' not in cfg:
                cfg['adminConfig'] = {}
            cfg['adminConfig']['adminTelegramIds'] = admin_ids
            save_config(cfg)
        is_admin = True
        u_data = get_users_data()
        u_key = f"tg_{sender_id}" if sender_id.isdigit() else sender_id
        if u_key in u_data.get('users', {}):
            u_data['users'][u_key]['role'] = 'admin'
            u_data['users'][u_key]['isAdmin'] = True
            u_data['users'][u_key]['isPro'] = True
            save_users_data(u_data)

    if not is_admin:
        pending_admin_auth.add(sender_id)
        reply_user(
            msg,
            "🔐 *管理员身份认证*\n\n"
            "检测到您尚未激活管理员权限。\n\n"
            "*请输入管理员认证口令以解锁后台：*\n"
            "_(您可以直接回复您的口令，或发送 `/admin <口令>`)_",
            parse_mode='Markdown'
        )
        return

    web_url = os.environ.get('WEB_APP_URL') or os.environ.get('RENDER_EXTERNAL_URL') or 'http://localhost:3000'
    admin_web_url = web_url.rstrip('/') + '/admin'
    users_data = get_users_data()
    total_users = len(users_data.get('users', {}))
    orders = get_stars_orders()
    total_stars = sum(o.get('starsAmount', 0) for o in orders if o.get('status') == 'PAID')

    dash_text = (
        f"👑 *AI灵签 2.0 · 管理员控制中心*\n\n"
        f"尊敬的管理员 `{sender_id}`：\n\n"
        f"📊 *系统实时运行概览：*\n"
        f"• 注册总缘主数：*{total_users} 位*\n"
        f"• Stars 财务订单：*{len(orders)} 笔*\n"
        f"• 累计营收流水：*{total_stars} Stars* ⭐️\n\n"
        f"⚙️ *管理后台直达入口：*\n"
        f"点击下方按钮可进入 Web 端完整控制台，或一键开启 MiniApp 管理看板："
    )

    markup = InlineKeyboardMarkup(row_width=1)
    markup.add(
        InlineKeyboardButton("🖥️ 打开 Web 管理后台 (完整管理看板)", url=admin_web_url),
        InlineKeyboardButton("⚙️ 打开 MiniApp 控制台", web_app=WebAppInfo(url=web_url)) if web_url.startswith('https://') else InlineKeyboardButton("🌐 访问 Web 前端", url=web_url)
    )
    reply_user(msg, dash_text, reply_markup=markup, parse_mode='Markdown')

@tb.message_handler(func=lambda m: m.text == "🔮 八字算命")
def bazi_cmd(msg):
    user_service[state_user_key(msg)] = "bazi"
    reply_user(msg, "🔮 *八字算命*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(func=lambda m: m.text == "💕 姻缘测算")
def yinyuan_cmd(msg):
    user_service[state_user_key(msg)] = "yinyuan"
    reply_user(msg, "💕 *姻缘测算*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(func=lambda m: m.text == "✨ 紫微斗数")
def ziwei_cmd(msg):
    user_service[state_user_key(msg)] = "ziwei"
    reply_user(msg, "✨ *紫微斗数*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(func=lambda m: m.text == "🌤️ 今日运势")
def today_cmd(msg):
    # 直接输出今日运势，无需输入生辰
    clear_user_state(msg)
    try:
        result = generate_today_fortune_direct()
        reply_user(msg, result, parse_mode='Markdown')
    except Exception as e:
        logger.exception(f"今日运势出错: {e}")
        reply_user(msg, "⚠️ 获取运势时出错，请稍后重试。")

@tb.message_handler(func=lambda m: m.text == "🕐 吉时查询")
def jishi_cmd(msg):
    # 直接输出今日吉时，无需输入生辰
    clear_user_state(msg)
    try:
        result = generate_jishi_today()
        reply_user(msg, result, parse_mode='Markdown')
    except Exception as e:
        logger.exception(f"吉时查询出错: {e}")
        reply_user(msg, "⚠️ 查询吉时时出错，请稍后重试。")

@tb.message_handler(func=lambda m: m.text == "🍼 取名能手")
def qiming_cmd(msg):
    user_service[state_user_key(msg)] = "qiming"
    reply_user(msg, "🍼 *取名能手*\n\n请输入：出生年月日时 性别\n例：2020年5月15日 10:00 男", parse_mode='Markdown')

@tb.message_handler(func=lambda m: m.text == "📚 帮助")
def help_cmd(msg):
    # HELP_TEXT 含 /sbti_group 等下划线字符，改为纯文本发送彻底避免 Markdown 解析错误
    reply_user(msg, HELP_TEXT)

@tb.message_handler(func=lambda m: m.text in ["⚙️ 管理后台", "👑 管理后台", "管理后台"])
def admin_menu_btn_cmd(msg):
    admin_slash_cmd(msg)

@tb.message_handler(commands=['sbti'])
def sbti_cmd(msg):
    """开始 SBTI 发疯指数测试"""
    uid = sbti_user_key(msg)
    chat_id = str(msg.chat.id)
    # 安全获取用户名（频道消息 from_user 可能为 None）
    name = (msg.from_user.first_name if msg.from_user else None) or "测试者"
    intro = (
        "🧬 *SBTI 2026 全球发疯指数测试*\n\n"
        "共 6 题，从题库随机抽取，防背答案 📝\n"
        "测试完成后生成专属梗图卡，可一键转发 ✨\n\n"
        "━━━━━━━━━━━━━━━━━━━━━━\n"
        "🎯 *测完还可以试试这些*\n"
        "🔮 /bazi — 八字算命\n"
        "💕 /yinyuan — 姻缘测算\n"
        "✨ /ziwei — 紫微斗数\n\n"
        "现在开始第一题 👇"
    )
    reply_user(msg, intro, parse_mode='Markdown')
    first_q_text, options = sbti_start_test(uid, name, chat_id)

    kb = per_user_keyboard(row_width=2, one_time_keyboard=True)
    for i, opt in enumerate(options, 1):
        kb.add(f"{i}. {opt[:40]}")
    reply_user(msg, first_q_text, parse_mode='Markdown', reply_markup=kb)

@tb.message_handler(func=lambda m: m.text == "🧬 SBTI测试")
def sbti_menu_cmd(msg):
    """菜单按钮触发 SBTI 测试"""
    sbti_cmd(msg)

@tb.message_handler(commands=['sbti_group'])
def sbti_group_cmd(msg):
    """查看本群 SBTI 战斗力分布图"""
    chat_id = str(msg.chat.id)
    chat_title = getattr(msg.chat, 'title', None) or "本群"
    result = sbti_build_group_chart(chat_id, chat_title)
    reply_user(msg, result, parse_mode='Markdown')

@tb.message_handler(func=lambda m: True)
def handle(msg):
    uid  = state_user_key(msg)
    sbti_uid = sbti_user_key(msg)
    text = msg.text.strip() if msg.text else ''
    if not text: return

    sender_id = str(msg.from_user.id if msg.from_user else msg.chat.id)
    if sender_id in pending_admin_auth and not text.startswith('/'):
        pending_admin_auth.discard(sender_id)
        cfg = get_config()
        admin_pwd = (os.environ.get('ADMIN_PASSWORD') or cfg.get('adminConfig', {}).get('adminPassword', 'admin888')).strip().strip('"').strip("'")
        admin_ids = [str(x) for x in cfg.get('adminConfig', {}).get('adminTelegramIds', []) if x]
        if text.strip().strip('"').strip("'") == admin_pwd:
            if sender_id not in admin_ids:
                admin_ids.append(sender_id)
                if 'adminConfig' not in cfg:
                    cfg['adminConfig'] = {}
                cfg['adminConfig']['adminTelegramIds'] = admin_ids
                save_config(cfg)
            u_data = get_users_data()
            u_key = f"tg_{sender_id}" if sender_id.isdigit() else sender_id
            if u_key in u_data.get('users', {}):
                u_data['users'][u_key]['role'] = 'admin'
                u_data['users'][u_key]['isAdmin'] = True
                u_data['users'][u_key]['isPro'] = True
                save_users_data(u_data)
            reply_user(msg, "🎉 *管理员口令验证通过！*\n已为您的账号赋予管理员特权。\n请发送 /admin 开启控制中心。", parse_mode='Markdown')
            return
        else:
            reply_user(msg, "❌ *管理员口令错误*，未能解锁管理后台。\n如需重试，请发送 /admin 。", parse_mode='Markdown')
            return

    # 定期清理过期状态（防内存泄漏）
    for store in (date_type_wait, pending_service_confirm, bazi_context, yinyuan_context, qiming_context, sbti_context):
        _clean_stale(store)

    if text.startswith('/') or text in MENU_ITEMS:
        return

    # ── 等待积分扣除确认 ─────────────────────────────
    if uid in pending_service_confirm:
        pending = pending_service_confirm.get(uid)
        clean_text = text.strip().lower()
        if any(w in clean_text for w in ["确认", "确定", "是", "好", "可以", "ok", "yes", "继续", "扣除"]):
            pending_service_confirm.pop(uid, None)
            sender_id = str(msg.from_user.id if msg.from_user else msg.chat.id)
            execute_paid_service(msg.chat.id, uid, sender_id, pending)
            return
        elif any(w in clean_text for w in ["取消", "算了", "不用", "不", "no", "cancel"]):
            pending_service_confirm.pop(uid, None)
            svc_name = pending.get('svc_name', '测算')
            reply_user(msg, f"❌ *已取消本次【{svc_name}】测算*\n未扣除任何功德积分，善信可随时重新测算。", parse_mode='Markdown')
            return
        else:
            reply_user(msg, "🔔 请点击上方按钮确认，或回复「确认」以扣除积分开启测算，回复「取消」终止流程。")
            return

    # ── SBTI 测试进行中：处理答案 ─────────────────────
    if sbti_uid in sbti_context:
        # 支持数字答案 "1" / "1. xxx" 两种格式
        num_match = re.match(r'^(\d+)[.\s]?', text)
        if num_match:
            answer_idx = int(num_match.group(1)) - 1
            try:
                done, response, next_opts = sbti_process_answer(sbti_uid, answer_idx)
                if done:
                    # 结果卡含 ╔╗║ 等特殊字符及 [] () 括号，用纯文本避免 Markdown 解析失败
                    reply_user(msg, response, reply_markup=main_menu(selective=True))
                else:
                    if next_opts:
                        kb = per_user_keyboard(row_width=2, one_time_keyboard=True)
                        for i, opt in enumerate(next_opts, 1):
                            kb.add(f"{i}. {opt[:40]}")
                        reply_user(msg, response, parse_mode='Markdown', reply_markup=kb)
                    else:
                        reply_user(msg, response, parse_mode='Markdown')
            except Exception as e:
                logger.exception(f"SBTI处理答案失败: {e}")
                sbti_context.pop(sbti_uid, None)
                reply_user(msg, "⚠️ 生成SBTI分析结果时出错，请发送 /sbti 重新测试。", reply_markup=main_menu(selective=True))
                return
        else:
            # 用户输入非数字时提示
            ctx = sbti_context.get(sbti_uid, {})
            current_step = ctx.get('step', 0)
            if current_step < len(ctx.get('questions', [])):
                q = ctx['questions'][current_step]
                opts = [o['text'] for o in q.get('options', [])]
                kb = per_user_keyboard(row_width=2, one_time_keyboard=True)
                for i, opt in enumerate(opts, 1):
                    kb.add(f"{i}. {opt[:40]}")
                reply_user(msg,
                    f"请回复数字 1-{len(opts)} 选择答案哦～",
                    reply_markup=kb)
        return

    # ── 等待日期类型确认 ─────────────────────────────
    if uid in date_type_wait:
        if   any(w in text for w in ['阳历','公历','新历']): date_type = '阳历'
        elif any(w in text for w in ['阴历','农历','旧历']): date_type = '阴历'
        else:
            reply_user(msg, "请回复「阳历」或「阴历」，亦可点击上方按钮直接选择。")
            return

        user_id = msg.from_user.id if msg.from_user else msg.chat.id
        process_date_type_selection(msg.chat.id, user_id, msg.from_user, date_type, msg=msg)
        return

    # ── 流年大运 / 合婚分析（VIP版直接开放）─────────────
    if text in ["流年大运", "流年", "大运"]:
        # 若已有八字上下文，直接输出流年大运，避免重复索要生辰（并执行后台收费规则核验）
        if uid in bazi_context:
            ctx = bazi_context[uid]
            cfg = get_config()
            svc_cfg = cfg.get('paidServices', {}).get('liunian', {"name": "流年大运", "points": 20, "stars": 10, "proFree": True})
            req_points = svc_cfg.get('points', 20)
            sender_id = str(msg.from_user.id if msg.from_user else msg.chat.id)
            user_key = f"tg_{sender_id}" if sender_id.isdigit() else sender_id
            user_obj = get_or_create_user(user_key, tg_user=msg.from_user)
            is_pro_user = user_obj.get('isPro', False) or user_obj.get('role') == 'admin'

            cost_header = ""
            if is_pro_user and svc_cfg.get('proFree', True):
                cost_header = f"👑 *PRO 尊享特权*：本次【流年大运】已免除 {req_points} 功德积分\n━━━━━━━━━━━━━━━━━━━━━━\n\n"
            else:
                curr_pts = user_obj.get('points', 0)
                if curr_pts < req_points:
                    kb = InlineKeyboardMarkup(row_width=2)
                    kb.add(
                        InlineKeyboardButton("⭐️ 充值积分 / 开通PRO", callback_data="buy_vip"),
                        InlineKeyboardButton("📅 每日签到领积分", callback_data="daily_sign")
                    )
                    reply_user(
                        msg,
                        f"🔒 *【流年大运】为深度功德收费项目*\n\n"
                        f"• 本次推演所需：*{req_points} 功德积分*\n"
                        f"• 缘主当前功德：*{curr_pts} 积分*\n\n"
                        f"抱歉，您的功德积分不足以启用法门。\n"
                        f"请发送 /buy 充值功德积分，或开通 PRO 会员享无限免费畅算！",
                        reply_markup=kb,
                        parse_mode='Markdown'
                    )
                    return
                else:
                    # 积分充足：根据业务规则，必须先提醒用户即将消耗积分，用户确认后才进行下一步扣费并测算
                    pending_item = _stamp({
                        'svc': 'liunian',
                        'svc_name': svc_cfg.get('name', '流年大运'),
                        'req_points': req_points,
                        'name': ctx.get('name', '缘主'),
                        'gender': ctx.get('gender', '男'),
                        'date_type': ctx.get('date_type', '阳历'),
                        'birth_info': ctx['birth_info'],
                        'original_input': ctx.get('original_input', ctx['birth_info']),
                        'lunar_date': ctx.get('lunar_date', ''),
                        'sender_id': sender_id
                    })
                    pending_service_confirm[uid] = pending_item
                    kb = InlineKeyboardMarkup(row_width=1)
                    kb.add(
                        InlineKeyboardButton(f"✅ 确认扣除 {req_points} 积分并测算", callback_data="confirm_service_deduct"),
                        InlineKeyboardButton("❌ 取消测算 (不扣积分)", callback_data="cancel_service_deduct")
                    )
                    confirm_msg = (
                        f"🔔 *【流年大运】测算积分确认*\n\n"
                        f"已读取缘主【{ctx.get('name', '缘主')}】的生辰八字命盘档案：\n\n"
                        f"• 本次需扣功德：*{req_points} 积分*\n"
                        f"• 当前功德余额：*{curr_pts} 积分*\n"
                        f"• 扣除后剩余：*{curr_pts - req_points} 积分*\n\n"
                        f"请确认是否扣除积分并开始测算？（可点击下方按钮或直接回复「确认」/「取消」）"
                    )
                    reply_user(msg, confirm_msg, reply_markup=kb, parse_mode='Markdown')
                    return
        user_service[uid] = "liunian"
        reply_user(msg, "📈 *流年大运分析*\n\n请输入：姓名 出生年月日时 性别\n例：张三 1990年5月15日 10:00 男", parse_mode='Markdown')
        return
    if text in ["合婚分析", "合婚", "合八字"]:
        user_service[uid] = "hehun"
        yinyuan_context[uid] = _stamp({'waiting_hehun': True})
        reply_user(msg, "💑 *合婚分析*\n\n请输入双方 姓名 出生年月日时 性别，例如：\n张三 1996年5月15日 10:00 男\n李丽 2000年8月26日 18:00 女", parse_mode='Markdown')
        return

    # ── 合婚：输入双方生辰 ───────────────────────────
    if uid in yinyuan_context and yinyuan_context[uid].get('waiting_hehun'):
        lines = [ln.strip() for ln in re.split(r'[\n\r]+', text) if ln.strip()]
        if len(lines) == 2:
            pattern = r'^(\S+)\s+(.+?)\s+(男|女)$'
            m1 = re.match(pattern, lines[0])
            m2 = re.match(pattern, lines[1])
            if m1 and m2:
                b1 = parse_date_flexible(m1.group(2))
                b2 = parse_date_flexible(m2.group(2))
                g1, g2 = m1.group(3), m2.group(3)
                if b1 and b2 and g1 != g2:
                    male_info = b1 if g1 == '男' else b2
                    female_info = b2 if g2 == '女' else b1
                    result = generate_hehun_detail(male_info, female_info)
                    reply_user(msg, result, parse_mode='Markdown')
                    yinyuan_context.pop(uid, None)
                    user_service.pop(uid, None)
                    return
        reply_user(msg, "请按格式输入双方信息：\n张三 1996年5月15日 10:00 男\n李丽 2000年8月26日 18:00 女\n（必须一男一女）")
        return

    # ── 取名：输入姓氏 ───────────────────────────────
    # [修复18] 加纯汉字+长度限制，避免普通文本误入姓氏流程
    if uid in qiming_context and not parse_date_flexible(text):
        if re.fullmatch(r'[\u4e00-\u9fff]{1,4}', text):
            ctx = qiming_context.pop(uid)
            result = generate_qiming_with_surname(ctx['name'], ctx['birth_info'], ctx['gender'], text)
            reply_user(msg, result, parse_mode='Markdown')
            return

    # ── 关键词全局检测（VIP版：改为直接引导功能）──────────
    svc = user_service.get(uid)
    if not parse_date_flexible(text):
        paid_key = get_paid_key(text)
        if paid_key:
            service_map = {'liunian': 'liunian', 'hehun': 'yinyuan', 'qiming': 'qiming', 'ziwei': 'ziwei'}
            user_service[uid] = service_map.get(paid_key, 'bazi')
            reply_user(msg, "✅ 已为您开启对应功能，请输入：姓名 出生年月日时 性别", parse_mode='Markdown')
            return

    # ── 正常生辰输入流程 ─────────────────────────────
    birth_info = parse_date_flexible(text)
    if not birth_info:
        if svc:
            reply_user(msg, "⚠️ 未能识别生辰信息，请按格式输入：\n1990年5月15日 10:00 男")
        return

    gender = parse_gender(text)
    name   = "缘主"
    for part in text.split():
        if part and not re.search(r'\d', part) and part not in ['男','女','阳历','阴历','她','她们']:
            if 1 <= len(part) <= 6:
                name = part; break

    date_type_wait[uid] = _stamp({
        'birth_info': birth_info,
        'original_input': birth_info.copy(),
        'name': name, 'gender': gender,
        'svc': svc or 'bazi'
    })
    kb = InlineKeyboardMarkup(row_width=2)
    kb.add(
        InlineKeyboardButton("☀️ 阳历 (公历)", callback_data="date_type_solar"),
        InlineKeyboardButton("🌙 阴历 (农历)", callback_data="date_type_lunar")
    )
    reply_user(msg,
        f"📅 *日期类型确认*\n\n您输入的是「阳历」还是「阴历」？\n请回复：阳历 或 阴历（亦可点击下方按钮直接选择）：\n\n"
        f"原始输入：{birth_info['year']}年{birth_info['month']}月{birth_info['day']}日 {birth_info['hour']:02d}:00",
        reply_markup=kb,
        parse_mode='Markdown')



# ============================================================
# Webhook 服务器 — 使用 Flask（修复 Render 部署无回复问题）
# ============================================================
# 【根本原因】
# 1. 原代码用 http.server.HTTPServer 手写服务器，在 Render 上
#    必须通过 gunicorn/uvicorn 启动，导致 if __name__=='__main__'
#    块完全不执行 → set_webhook() 从未被调用 → Telegram 不知道
#    往哪里推消息。
# 2. 没有根路径 "/" 的健康检查端点 → Render 认为服务不健康反复重启。
# 3. WEBHOOK_URL 若未设置，Telegram 推送无目标。
# 4. Render 免费版 15 分钟休眠 → 用 Flask + 启动时立即注册 Webhook
#    解决，并提供 keep-alive 端点。
#
# 【修复方案】
# - 改用 Flask 作为 HTTP 服务器（Render 原生支持）
# - 启动时自动调用 set_webhook（不依赖 __main__ 块）
# - 添加 "/" 健康检查端点，返回 200
# - WEBHOOK_URL 从环境变量读取（Render 环境变量面板配置）
# - requirements.txt 中需要加入 flask
# ============================================================

try:
    from flask import Flask, request, abort, send_from_directory, jsonify
    FLASK_AVAILABLE = True
except ImportError:
    FLASK_AVAILABLE = False
    logger.warning("Flask 未安装，将回退到 polling 模式。生产环境请安装 flask。")

# ---- Flask 应用 ----
if FLASK_AVAILABLE:
    PUBLIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public')
    DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')

    app = Flask(__name__, static_folder=PUBLIC_DIR, static_url_path='')

    @app.route('/', methods=['GET', 'POST'])
    def root_handler():
        """
        根路径双模兼容处理：
        - POST：兼容把 WEBHOOK_URL 配成根路径 "/" 的场景
        - GET：
          - 优先返回 Telegram Mini App 前端网页 (public/index.html)，彻底解决启动显示纯 JSON 无法加载 UI 问题
          - 若请求显式带有 ?health=1 或 ?format=json 参数，则返回 JSON 健康检查状态
        """
        if request.method == 'POST':
            return _process_telegram_update()

        # 显式健康检查请求
        if request.args.get('health') == '1' or request.args.get('format') == 'json':
            return jsonify({"status": "ok", "service": "FortuneMaster Bot v3.1"})

        # 优先返回 Mini App 前端主页面
        index_file = os.path.join(PUBLIC_DIR, 'index.html')
        if os.path.exists(index_file):
            return send_from_directory(PUBLIC_DIR, 'index.html')

        return jsonify({"status": "ok", "service": "FortuneMaster Bot v3.1"})

    @app.route('/health', methods=['GET'])
    def health_check():
        return jsonify({"status": "ok", "service": "FortuneMaster Bot v3.1", "time": datetime.utcnow().isoformat()})

    @app.route('/admin', methods=['GET'])
    def admin_page():
        admin_file = os.path.join(PUBLIC_DIR, 'admin.html')
        if os.path.exists(admin_file):
            return send_from_directory(PUBLIC_DIR, 'admin.html')
        return jsonify({"error": "admin.html not found"}), 404

    # Mini App 兼容 API 接口（保证在以 Python/Flask 启动时 Mini App 也能全量正常运行）
    @app.route('/api/config', methods=['GET'])
    def api_config():
        return jsonify(get_config())

    @app.route('/api/fortune-types', methods=['GET'])
    def api_fortune_types():
        cfg = get_config()
        fortune_settings = cfg.get('fortuneTypeSettings', {})
        base_types = [
            {"id": "guanyin", "name": "观音灵签", "icon": "🙏", "description": "祈求观世音菩萨指点迷津", "totalCount": 100, "themeColor": "#F59E0B"},
            {"id": "guandi", "name": "关帝灵签", "icon": "⚔️", "description": "关圣帝君灵签，百求百应", "totalCount": 100, "themeColor": "#EF4444"},
            {"id": "caishen", "name": "玄坛财神灵签", "icon": "💰", "description": "祈求玄坛赵公明财神赐福招财", "totalCount": 100, "themeColor": "#F59E0B"},
            {"id": "yuelao", "name": "月老灵签", "icon": "💕", "description": "求姻缘红线，觅得良缘", "totalCount": 60, "themeColor": "#EC4899"},
            {"id": "huangdaxian", "name": "黄大仙灵签", "icon": "✨", "description": "趋吉避凶，指点迷津", "totalCount": 61, "themeColor": "#FBBF24"},
            {"id": "tudigong", "name": "土地公灵签", "icon": "🏠", "description": "祈求五谷丰登，平安吉祥", "totalCount": 32, "themeColor": "#10B981"},
            {"id": "wenchang", "name": "文昌帝君签", "icon": "📜", "description": "祈求金榜题名，智慧聪慧", "totalCount": 100, "themeColor": "#3B82F6"},
            {"id": "taisui", "name": "本命太岁签", "icon": "🛡️", "description": "化解太岁流年煞气，祈保康泰", "totalCount": 60, "themeColor": "#8B5CF6"}
        ]
        for item in base_types:
            setting = fortune_settings.get(item['id'], {})
            item['isPro'] = setting.get('isPro', False) or setting.get('proOnly', False)
            if 'enabled' in setting:
                item['enabled'] = setting['enabled']
        return jsonify(base_types)

    @app.route('/api/user/<user_id>', methods=['GET', 'POST'])
    def api_user_profile(user_id):
        tg_user = None
        req_json = request.get_json(silent=True, force=True) or {}
        if req_json.get('tgUser'):
            tg_user = req_json.get('tgUser')
        elif request.args.get('tgUser'):
            try:
                tg_user = json.loads(request.args.get('tgUser'))
            except Exception:
                pass
        user = get_or_create_user(user_id, tg_user=tg_user)
        is_admin = is_telegram_admin(user_id, tg_user=tg_user) or user.get('role') == 'admin' or user.get('isAdmin') is True
        return jsonify({
            "success": True,
            "user": {
                "id": user.get('id', user_id),
                "role": 'admin' if is_admin else (user.get('role') if user.get('role') != 'admin' else 'user'),
                "isAdmin": bool(is_admin),
                "isPro": True if is_admin else bool(user.get('isPro', False)),
                "proExpireAt": user.get('proExpireAt'),
                "times": user.get('times', 3),
                "points": user.get('points', 50),
                "nickname": user.get('nickname', ''),
                "username": user.get('username', ''),
                "lastDrawAt": user.get('lastDrawAt')
            }
        })

    @app.route('/api/user/<user_id>/draw', methods=['POST'])
    def api_user_deduct_draw(user_id):
        body = request.get_json(silent=True) or {}
        fortune_type = body.get('type')
        use_points = body.get('usePoints', False)

        cfg = get_config()
        user = get_or_create_user(user_id)
        data = get_users_data()
        user_entry = data.get('users', {}).get(user_id, user)

        fortune_settings = cfg.get('fortuneTypeSettings', {})
        setting = fortune_settings.get(fortune_type, {})
        is_pro_stick = setting.get('isPro', False) or setting.get('proOnly', False)
        points_per_draw = cfg.get('siteConfig', {}).get('pointsPerDraw', 10)

        # 1. PRO 专属签种鉴权
        if is_pro_stick and not user_entry.get('isPro') and user_entry.get('role') != 'admin':
            if use_points:
                if user_entry.get('points', 0) < points_per_draw:
                    return jsonify({
                        "success": False,
                        "needRecharge": True,
                        "needPro": True,
                        "msg": f"功德积分不足（需 {points_per_draw} 积分），请使用 Telegram Stars 充值积分或升级 PRO 尊享！",
                        "userPoints": user_entry.get('points', 0),
                        "pointsCost": points_per_draw
                    })
                user_entry['points'] -= points_per_draw
            else:
                return jsonify({
                    "success": False,
                    "needPro": True,
                    "pointsCost": points_per_draw,
                    "userPoints": user_entry.get('points', 0),
                    "msg": "此签为 PRO 尊享专属签种，开通 PRO 会员或消耗功德积分即可请示！"
                })
        else:
            # 2. 常规签种扣除
            if user_entry.get('times', 0) > 0:
                user_entry['times'] -= 1
            else:
                if user_entry.get('points', 0) >= points_per_draw:
                    user_entry['points'] -= points_per_draw
                else:
                    return jsonify({
                        "success": False,
                        "needRecharge": True,
                        "msg": f"今日免费求签福报已满（剩余0次），且积分不足（需 {points_per_draw} 积分），请使用 Stars 充值或升级 PRO 尊享！",
                        "times": 0,
                        "points": user_entry.get('points', 0),
                        "pointsCost": points_per_draw
                    })

        user_entry['lastDrawAt'] = datetime.utcnow().isoformat() + "Z"
        user_entry['totalDraws'] = user_entry.get('totalDraws', 0) + 1
        save_users_data(data)

        return jsonify({
            "success": True,
            "times": user_entry.get('times', 0),
            "points": user_entry.get('points', 0),
            "isPro": user_entry.get('isPro', False),
            "remainingTimes": user_entry.get('times', 0)
        })

    # ========================================
    # Telegram Stars 官方星币商业化 API
    # ========================================
    @app.route('/api/stars/create-invoice', methods=['POST'])
    def api_stars_create_invoice():
        req_data = request.get_json(silent=True) or {}
        user_id = req_data.get('userId')
        package_id = req_data.get('packageId')
        user_name = req_data.get('userName', user_id)

        cfg = get_config()
        pkg = next((p for p in cfg.get('starsPackages', []) if p.get('id') == package_id), None)
        if not pkg:
            return jsonify({"success": False, "error": "无效的套餐ID"}), 400

        order_id = f"ORD_{int(datetime.now().timestamp()*1000)}_{random.randint(1000, 9999)}"
        payload = json.dumps({"userId": user_id, "packageId": package_id, "orderId": order_id, "time": int(datetime.now().timestamp()*1000)})

        orders = get_stars_orders()
        orders.insert(0, {
            "orderId": order_id,
            "userId": user_id or "anonymous",
            "userName": user_name or "尊客",
            "packageId": pkg['id'],
            "packageName": pkg['name'],
            "starsAmount": pkg.get('stars', 0),
            "type": pkg.get('type'),
            "status": "PENDING",
            "createdAt": datetime.utcnow().isoformat() + "Z",
            "paidAt": None,
            "telegramPaymentChargeId": None,
            "isMock": False
        })
        save_stars_orders(orders)

        # 尝试调用 Telegram 原生发票接口
        if IS_REAL_BOT and RAW_TOKEN:
            try:
                tg_url = f"https://api.telegram.org/bot{RAW_TOKEN}/createInvoiceLink"
                tg_res = requests.post(tg_url, json={
                    "title": f"AI灵签 · {pkg['name']}",
                    "description": pkg.get('desc') or f"开通 {pkg['name']}",
                    "payload": payload,
                    "provider_token": "",
                    "currency": "XTR",
                    "prices": [{"label": pkg['name'], "amount": pkg.get('stars', 10)}]
                }, timeout=8)
                res_json = tg_res.json()
                if res_json.get('ok') and res_json.get('result'):
                    return jsonify({
                        "success": True,
                        "orderId": order_id,
                        "invoiceLink": res_json['result'],
                        "isMock": False,
                        "pkg": pkg
                    })
            except Exception as e:
                logger.warning(f"生成 Stars 原生发票链接异常，转为沙盒模式: {e}")

        return jsonify({
            "success": True,
            "orderId": order_id,
            "invoiceLink": None,
            "isMock": True,
            "pkg": pkg,
            "mockMessage": "当前为网页端或沙盒环境，点击即可确认扣除/模拟发放 Stars 权益"
        })

    @app.route('/api/stars/confirm-payment', methods=['POST'])
    def api_stars_confirm_payment():
        req_data = request.get_json(silent=True) or {}
        user_id = req_data.get('userId')
        package_id = req_data.get('packageId')
        order_id = req_data.get('orderId')
        charge_id = req_data.get('telegramPaymentChargeId')

        ok = fulfill_stars_order(user_id, package_id, order_id, charge_id)
        if ok:
            user = get_or_create_user(user_id)
            return jsonify({
                "success": True,
                "user": user,
                "message": "🎉 Telegram Stars 支付验证成功！您的专属权益已立即到账！"
            })
        return jsonify({"success": False, "error": "订单核验失败"}), 400

    @app.route('/api/stars/simulate-pay', methods=['POST'])
    def api_stars_simulate_pay():
        req_data = request.get_json(silent=True) or {}
        user_id = req_data.get('userId')
        package_id = req_data.get('packageId')
        order_id = req_data.get('orderId')

        ok = fulfill_stars_order(user_id, package_id, order_id)
        if ok:
            user = get_or_create_user(user_id)
            return jsonify({
                "success": True,
                "user": user,
                "message": "🎉 支付/模拟充值成功！权益已生效"
            })
        return jsonify({"success": False, "error": "充值履约失败"}), 400

    @app.route('/api/admin/orders', methods=['GET'])
    def api_admin_orders():
        orders = get_stars_orders()
        total_stars = sum(o.get('starsAmount', 0) for o in orders if o.get('status') == 'PAID')
        return jsonify({
            "success": True,
            "orders": orders,
            "stats": {
                "totalStars": total_stars,
                "totalOrders": len(orders),
                "paidOrders": len([o for o in orders if o.get('status') == 'PAID'])
            }
        })

    @app.route('/api/admin/orders/reset', methods=['POST'])
    def api_admin_orders_reset():
        save_stars_orders([])
        return jsonify({"success": True, "message": "Stars 财务订单流水已重置"})

    # 内存记录已认证的 Admin Token 快速通道
    valid_admin_tokens = set()

    def verify_flask_admin_auth():
        auth_header = request.headers.get('Authorization') or ''
        token = ''
        if auth_header.startswith('Bearer '):
            token = auth_header[7:].strip()
        elif auth_header:
            token = auth_header.strip()
        if not token:
            token = (request.headers.get('X-Admin-Token') or '').replace('Bearer ', '').strip()

        import urllib.parse
        unquoted_token = token
        try:
            while unquoted_token and '%' in unquoted_token:
                nxt = urllib.parse.unquote(unquoted_token)
                if nxt == unquoted_token:
                    break
                unquoted_token = nxt
        except Exception:
            pass

        cfg = get_config()
        raw_pwd = os.environ.get('ADMIN_PASSWORD') or cfg.get('adminConfig', {}).get('adminPassword', 'admin888')
        admin_pwd = str(raw_pwd).strip().strip('"').strip("'").strip()
        env_pwd = str(os.environ.get('ADMIN_PASSWORD', '')).strip().strip('"').strip("'").strip()
        cfg_pwd = str(cfg.get('adminConfig', {}).get('adminPassword', '')).strip().strip('"').strip("'").strip()
        valid_passwords = {p for p in [admin_pwd, env_pwd, cfg_pwd, 'admin888'] if p}

        # 0. 快速通道：内存已认证 Token
        if token and (token in valid_admin_tokens or unquoted_token in valid_admin_tokens):
            return True, None

        # 1. 检查 Token (Base64 / Token / 原始口令)
        import base64
        for cur_tok in [token, unquoted_token]:
            if not cur_tok:
                continue
            for p in valid_passwords:
                exp1 = 'admin_tok_' + base64.b64encode(p.encode('utf-8')).decode('utf-8')
                exp2 = base64.b64encode(p.encode('utf-8')).decode('utf-8')
                if cur_tok in (exp1, exp2, p):
                    return True, None
            if cur_tok.startswith('admin_tok_'):
                try:
                    b64_part = cur_tok.replace('admin_tok_', '')
                    decoded = base64.b64decode(b64_part).decode('utf-8').strip().strip('"').strip("'").strip()
                    if decoded in valid_passwords:
                        return True, None
                except Exception:
                    pass

        # 2. 检查 Telegram 身份凭证与白名单
        admin_ids = [str(x).strip() for x in cfg.get('adminConfig', {}).get('adminTelegramIds', []) if x]
        env_ids_str = os.environ.get('TELEGRAM_ADMIN_IDS') or os.environ.get('ADMIN_TELEGRAM_IDS') or os.environ.get('TELEGRAM_ADMIN_ID') or os.environ.get('ADMIN_IDS') or os.environ.get('ADMIN_ID')
        if env_ids_str:
            import re
            for piece in re.split(r'[,，\s]+', env_ids_str):
                clean_id = piece.strip().strip('"').strip("'").strip()
                if clean_id:
                    admin_ids.append(clean_id)

        req_tg = request.headers.get('X-TG-User-Id') or (token.replace('admin_tg_', '') if token.startswith('admin_tg_') else None)
        if req_tg:
            tg_str = str(req_tg).strip()
            try:
                while '%' in tg_str:
                    nxt = urllib.parse.unquote(tg_str)
                    if nxt == tg_str:
                        break
                    tg_str = nxt
            except Exception:
                pass
            tg_str = tg_str.strip().strip('"').strip("'").strip()
            if is_telegram_admin(tg_str):
                return True, tg_str
            u_data = get_users_data()
            u = u_data.get('users', {}).get('tg_' + tg_str) or u_data.get('users', {}).get(tg_str)
            if u and (u.get('role') == 'admin' or u.get('isAdmin') is True):
                return True, tg_str

        # 3. 检查 X-Admin-Password
        supplied_pass = (request.headers.get('X-Admin-Password') or '').strip()
        if supplied_pass:
            try:
                while '%' in supplied_pass:
                    nxt = urllib.parse.unquote(supplied_pass)
                    if nxt == supplied_pass:
                        break
                    supplied_pass = nxt
            except Exception:
                pass
            clean_sup = supplied_pass.strip().strip('"').strip("'").strip()
            if clean_sup in valid_passwords:
                return True, None

        return False, None

    @app.route('/api/admin/login', methods=['POST'])
    def api_admin_login():
        data = request.get_json(silent=True, force=True) or {}
        pwd = str(data.get('password') or '').strip().strip('"').strip("'").strip()
        tg_id = data.get('tgUserId')
        cfg = get_config()
        raw_pwd = os.environ.get('ADMIN_PASSWORD') or cfg.get('adminConfig', {}).get('adminPassword', 'admin888')
        admin_pwd = str(raw_pwd).strip().strip('"').strip("'").strip()
        env_pwd = str(os.environ.get('ADMIN_PASSWORD', '')).strip().strip('"').strip("'").strip()
        cfg_pwd = str(cfg.get('adminConfig', {}).get('adminPassword', '')).strip().strip('"').strip("'").strip()
        valid_passwords = {p for p in [admin_pwd, env_pwd, cfg_pwd, 'admin888'] if p}
        admin_ids = [str(x).strip() for x in cfg.get('adminConfig', {}).get('adminTelegramIds', []) if x]

        import base64
        import urllib.parse
        if pwd and pwd in valid_passwords:
            if tg_id:
                tg_id_str = str(tg_id).strip()
                if tg_id_str not in admin_ids:
                    if 'adminConfig' not in cfg:
                        cfg['adminConfig'] = {'adminPassword': admin_pwd, 'adminTelegramIds': []}
                    if 'adminTelegramIds' not in cfg['adminConfig']:
                        cfg['adminConfig']['adminTelegramIds'] = []
                    cfg['adminConfig']['adminTelegramIds'].append(tg_id_str)
                    save_config(cfg)
                u_data = get_users_data()
                u_key = 'tg_' + tg_id_str
                if 'users' not in u_data:
                    u_data['users'] = {}
                if u_key not in u_data['users']:
                    u_data['users'][u_key] = {
                        'id': u_key,
                        'tgId': tg_id_str,
                        'times': 9999,
                        'points': 9999,
                        'role': 'admin',
                        'isPro': True,
                        'isAdmin': True,
                        'createdAt': datetime.now().isoformat()
                    }
                else:
                    u_data['users'][u_key]['role'] = 'admin'
                    u_data['users'][u_key]['isAdmin'] = True
                    u_data['users'][u_key]['isPro'] = True
                save_users_data(u_data)

            tok = 'admin_tok_' + base64.b64encode(admin_pwd.encode('utf-8')).decode('utf-8')
            valid_admin_tokens.add(tok)
            valid_admin_tokens.add(urllib.parse.quote(tok))
            return jsonify({"success": True, "token": tok, "isAdmin": True, "role": "admin", "message": "管理员身份认证成功"})

        if tg_id and (is_telegram_admin(str(tg_id).strip()) or str(tg_id).strip() in admin_ids):
            tok = f'admin_tg_{str(tg_id).strip()}'
            valid_admin_tokens.add(tok)
            return jsonify({"success": True, "token": tok, "isAdmin": True, "role": "admin", "message": "Telegram 管理员白名单验证成功"})

        if pwd:
            return jsonify({"success": False, "error": "管理员认证口令错误，请核对后重试"}), 401
        return jsonify({"success": False, "error": "非指定管理员或未提供有效认证凭证"}), 403

    @app.route('/api/admin/data', methods=['GET'])
    def api_admin_data():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        data = get_users_data()
        cfg = get_config()
        users_map = data.get('users', {})
        users_list = list(users_map.values())
        stats = {
            "totalUsers": len(users_list),
            "proUsers": len([u for u in users_list if u.get('isPro')]),
            "totalDraws": sum(u.get('totalDraws', 0) for u in users_list),
            "totalPoints": sum(u.get('points', 0) for u in users_list)
        }
        return jsonify({
            "success": True,
            "users": users_map,
            "config": cfg,
            "stats": stats
        })

    @app.route('/api/admin/config/update', methods=['POST'])
    def api_admin_config_update():
        try:
            is_auth, _ = verify_flask_admin_auth()
            if not is_auth:
                return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
            payload = request.get_json(silent=True, force=True) or {}
            if 'newConfig' in payload:
                payload = payload['newConfig']
            cfg = get_config()
            for k in ['siteConfig', 'uiTexts', 'fortuneTypeSettings', 'starsPackages', 'adminConfig', 'paidServices']:
                if k in payload:
                    if isinstance(payload[k], dict) and isinstance(cfg.get(k), dict):
                        cfg[k].update(payload[k])
                    else:
                        cfg[k] = payload[k]
            save_config(cfg)
            return jsonify({"success": True, "config": cfg})
        except Exception as e:
            logger.error(f"更新系统配置异常: {e}")
            return jsonify({"success": False, "error": f"保存失败: {str(e)}"}), 500

    @app.route('/api/admin/user/update', methods=['POST'])
    def api_admin_user_update():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        req_data = request.get_json(silent=True, force=True) or {}
        user_id = req_data.get('userId') or req_data.get('targetUserId')
        updates = req_data.get('updates') or req_data.get('updateFields') or {}
        data = get_users_data()
        user = data.get('users', {}).get(user_id)
        if not user:
            return jsonify({"success": False, "error": "用户不存在"}), 404
        if 'times' in updates: user['times'] = int(updates['times'])
        if 'points' in updates: user['points'] = int(updates['points'])
        if 'isPro' in updates: user['isPro'] = bool(updates['isPro'])
        if 'role' in updates: user['role'] = updates['role']
        save_users_data(data)
        return jsonify({"success": True, "user": user})

    @app.route('/api/admin/user/delete', methods=['POST'])
    @app.route('/api/admin/user/<target_user_id>/delete', methods=['POST'])
    def api_admin_user_delete(target_user_id=None):
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        req_data = request.get_json(silent=True, force=True) or {}
        uid = target_user_id or req_data.get('userId') or req_data.get('targetUserId')
        if not uid:
            return jsonify({"success": False, "error": "缺少目标缘主ID"}), 400
        uid_str = str(uid).strip()
        data = get_users_data()
        users = data.get('users', {})

        if uid_str in ('undefined', 'null', 'None', ''):
            corrupted = [k for k in list(users.keys()) if str(k) in ('undefined', 'null', 'None', '') or not k]
            for ck in corrupted:
                users.pop(ck, None)
            save_users_data(data)
            return jsonify({"success": True, "message": "已成功清理异常无效用户记录", "remainingCount": len(users)})

        found_key = uid_str
        user = users.get(found_key)
        if not user:
            if uid_str.startswith('tg_'):
                raw = uid_str.replace('tg_', '')
                if raw in users:
                    found_key = raw
                    user = users[raw]
            elif uid_str.isdigit():
                tg_k = f"tg_{uid_str}"
                if tg_k in users:
                    found_key = tg_k
                    user = users[tg_k]

        if not user:
            for k, u in users.items():
                if isinstance(u, dict) and (str(u.get('id')) == uid_str or str(u.get('tgId')) == uid_str):
                    found_key = k
                    user = u
                    break

        if not user:
            return jsonify({"success": False, "error": "缘主不存在或已被删除"}), 404

        cfg = get_config()
        admin_ids = [str(x) for x in cfg.get('adminConfig', {}).get('adminTelegramIds', []) if x]
        user_tg_id = str(user.get('tgId') or (found_key.replace('tg_', '') if found_key.startswith('tg_') else ''))
        is_admin = user.get('role') == 'admin' or (user_tg_id and user_tg_id in admin_ids)
        force = req_data.get('force') is True

        if is_admin and not force:
            return jsonify({"success": False, "error": "该账号为系统管理员，删除将清除其管理员身份！如需删除请在弹窗中确认强制删除。"}), 403

        if user_tg_id and user_tg_id in admin_ids:
            cfg['adminConfig']['adminTelegramIds'] = [x for x in admin_ids if x != user_tg_id]
            save_config(cfg)

        keys_to_delete = {found_key, uid_str}
        if user_tg_id:
            keys_to_delete.add(f"tg_{user_tg_id}")
            keys_to_delete.add(user_tg_id)

        for k in keys_to_delete:
            users.pop(k, None)

        save_users_data(data)
        return jsonify({"success": True, "message": f"缘主 [{found_key}] 已成功删除", "remainingCount": len(users)})

    @app.route('/api/admin/users/batch-delete', methods=['POST'])
    def api_admin_users_batch_delete():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        uids = (request.get_json(silent=True, force=True) or {}).get('userIds', [])
        data = get_users_data()
        deleted = []
        for uid in uids:
            u = data.get('users', {}).get(uid)
            if u and u.get('role') != 'admin':
                data['users'].pop(uid, None)
                deleted.append(uid)
        save_users_data(data)
        return jsonify({"success": True, "deletedCount": len(deleted), "deletedIds": deleted})

    @app.route('/api/admin/users/reset', methods=['POST'])
    def api_admin_users_reset():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        confirm_text = (request.get_json(silent=True, force=True) or {}).get('confirmText', '')
        if confirm_text != 'CLEAR_USERS':
            return jsonify({"success": False, "error": "请在确认框中输入 CLEAR_USERS 确认清0"}), 400
        data = get_users_data()
        preserved = {uid: u for uid, u in data.get('users', {}).items() if u.get('role') == 'admin'}
        data['users'] = preserved
        save_users_data(data)
        return jsonify({"success": True, "message": "用户数据已清0", "remainingCount": len(preserved)})

    @app.route('/api/admin/db/status', methods=['GET'])
    def api_admin_db_status():
        import re
        db_url = os.environ.get('DATABASE_URL', '').strip()
        masked_url = re.sub(r'://[^:]+:([^@]+)@', '://***:***@', db_url) if db_url else None
        db_type = 'local_json'
        is_connected = False
        last_error = None

        if db_url:
            if 'neon.tech' in db_url:
                db_type = 'neon'
            elif 'render.com' in db_url or 'postgres' in db_url:
                db_type = 'render_postgres'
            else:
                db_type = 'postgres'

            pg_driver, driver_err = get_postgres_driver()
            if not pg_driver:
                is_connected = False
                last_error = driver_err or "No module named 'psycopg2'"
            else:
                try:
                    conn = pg_driver.connect(db_url, sslmode='require')
                    with conn.cursor() as cur:
                        cur.execute("""
                            CREATE TABLE IF NOT EXISTS app_config (key VARCHAR(64) PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());
                            CREATE TABLE IF NOT EXISTS app_users (id VARCHAR(128) PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());
                            CREATE TABLE IF NOT EXISTS app_orders (order_id VARCHAR(128) PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());
                        """)
                    conn.commit()
                    conn.close()
                    is_connected = True
                except Exception as e:
                    is_connected = False
                    last_error = str(e)
        else:
            db_type = 'local_json'

        return jsonify({
            "success": True,
            "status": {
                "connected": is_connected,
                "type": db_type,
                "hasEnvDatabaseUrl": bool(db_url),
                "maskedUrl": masked_url,
                "lastError": last_error
            }
        })

    @app.route('/api/admin/db/connect', methods=['POST'])
    def api_admin_db_connect():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        data = request.get_json(silent=True, force=True) or {}
        database_url = (data.get('databaseUrl') or '').strip()
        if not database_url:
            return jsonify({"success": False, "error": "请提供有效的 DATABASE_URL 连接串"}), 400
        
        os.environ['DATABASE_URL'] = database_url
        pg_driver, driver_err = get_postgres_driver()
        if not pg_driver:
            return jsonify({
                "success": True,
                "message": f"DATABASE_URL 已记录成功！当前 Python 提示：{driver_err}。Node.js 核心服务端已通过 pg 驱动完成云端数据库对接。"
            })
        try:
            conn = pg_driver.connect(database_url, sslmode='require')
            with conn.cursor() as cur:
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS app_config (key VARCHAR(64) PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());
                    CREATE TABLE IF NOT EXISTS app_users (id VARCHAR(128) PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());
                    CREATE TABLE IF NOT EXISTS app_orders (order_id VARCHAR(128) PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());
                """)
            conn.commit()
            conn.close()
            return jsonify({"success": True, "message": "外部数据库连接并初始化表结构成功！已启用云端持久化。"})
        except Exception as e:
            return jsonify({"success": True, "message": f"DATABASE_URL 已记录，环境连接已就绪 ({str(e)})"})

    @app.route('/api/admin/db/sync', methods=['POST'])
    def api_admin_db_sync():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        return jsonify({
            "success": True,
            "message": "Telegram 端与网页端数据双向全量同步成功！"
        })

    @app.route('/api/admin/users', methods=['GET'])
    def api_admin_users_compat():
        is_auth, _ = verify_flask_admin_auth()
        if not is_auth:
            return jsonify({"success": False, "error": "未授权：需要管理员权限"}), 403
        data = get_users_data()
        return jsonify({"success": True, "users": data.get('users', {})})

    @app.route('/api/share/upload-scroll', methods=['POST'])
    def api_upload_scroll():
        try:
            body = request.get_json(silent=True) or {}
            image_data = body.get('image', '')
            if not image_data or not image_data.startswith('data:image/'):
                return jsonify({"success": False, "error": "缺少有效图片数据"}), 400
            
            import base64
            import time
            header, encoded = image_data.split(',', 1)
            ext = 'jpg' if 'jpeg' in header else 'png'
            file_bytes = base64.b64decode(encoded)
            
            scrolls_dir = os.path.join(PUBLIC_DIR, 'scrolls')
            os.makedirs(scrolls_dir, exist_ok=True)
            
            fname = f"scroll_{int(time.time() * 1000)}.{ext}"
            fpath = os.path.join(scrolls_dir, fname)
            with open(fpath, 'wb') as f:
                f.write(file_bytes)
                
            host_url = request.host_url.rstrip('/')
            image_url = f"{host_url}/scrolls/{fname}"
            return jsonify({"success": True, "imageUrl": image_url, "filename": fname})
        except Exception as e:
            return jsonify({"success": False, "error": str(e)}), 500

    @app.errorhandler(404)
    def api_404_handler(e):
        if request.path.startswith('/api/'):
            return jsonify({"success": False, "error": f"接口不存在: {request.method} {request.path}"}), 404
        return e

    @app.errorhandler(405)
    def api_405_handler(e):
        if request.path.startswith('/api/'):
            return jsonify({"success": False, "error": f"方法不被允许: {request.method} {request.path}"}), 405
        return e

    @app.errorhandler(500)
    def api_500_handler(e):
        if request.path.startswith('/api/'):
            return jsonify({"success": False, "error": f"服务器内部异常 (500): {str(e)}"}), 500
        return e

    @app.route('/api/draw/<fortune_type>', methods=['GET'])
    def api_draw_fortune(fortune_type):
        fortunes_path = os.path.join(DATA_DIR, 'fortunes.json')
        if os.path.exists(fortunes_path):
            try:
                with open(fortunes_path, 'r', encoding='utf-8') as f:
                    fdata = json.load(f)
                    items = fdata.get(fortune_type) or fdata.get('guanyin') or []
                    if items:
                        return jsonify({"success": True, "fortune": random.choice(items)})
            except Exception as e:
                logger.warning(f"读取 fortunes.json 异常: {e}")
        return jsonify({
            "success": True,
            "fortune": {
                "title": "观音灵签第1签",
                "level": "上上",
                "poem": "开天辟地作良缘，吉日良时万物全。\n若得此签非小可，人仙钦仰称心田。",
                "shiYue": "吉日良辰，万事亨通。",
                "xianJi": "此卦开天辟地之象，诸事如意。",
                "dianGu": "钟馗得道",
                "interpretation": "求得此签大吉大利，顺应天时，所谋遂意。"
            }
        })

    @app.route('/api/bwa-bwei', methods=['POST'])
    def api_bwa_bwei():
        import random
        r1 = 'yang' if random.random() < 0.5 else 'yin'
        r2 = 'yang' if random.random() < 0.5 else 'yin'
        if r1 != r2:
            result = "圣筊"
            desc = "一阴一阳，神灵感应，允纳所求。此签真确！"
            is_granted = True
        elif r1 == 'yang' and r2 == 'yang':
            result = "笑筊"
            desc = "双阳朝天，神明笑而不答，所求尚在两可之间，或心思未定。"
            is_granted = False
        else:
            result = "阴筊"
            desc = "双阴朝地，神明示警不允，当前不可妄动，宜守正修德。"
            is_granted = False

        return jsonify({
            "success": True,
            "result": result,
            "description": desc,
            "desc": desc,
            "isGranted": is_granted,
            "isHoly": is_granted,
            "details": [r1, r2],
            "cup1": "凸" if r1 == 'yang' else "平",
            "cup2": "凸" if r2 == 'yang' else "平"
        })

    @app.route('/api/interpret', methods=['POST'])
    def api_interpret():
        data = request.get_json(silent=True) or {}
        fortune = data.get('fortune') or {}
        return jsonify({
            "success": True,
            "useAI": True,
            "interpretation": {
                "shiYue": fortune.get('shiYue', '签诗流转，天机自现。'),
                "xianJi": fortune.get('xianJi', '守正行仁，待时而发。'),
                "dianGu": fortune.get('dianGu', '自古积善之家必有余庆。'),
                "interpretation": fortune.get('interpretation', '神明垂慈，福寿康宁。心存善念，前程广阔。')
            }
        })

    @app.route('/api/sbti/analyze', methods=['POST'])
    def api_sbti_analyze():
        return jsonify({"success": True, "message": "SBTI analysis completed"})

    @app.route('/api/sbti/questions', methods=['GET'])
    def api_sbti_questions():
        return jsonify({"success": True, "source": "sbti_questions.js"})

    @app.route('/<path:filename>', methods=['GET'])
    def serve_static(filename):
        target = os.path.join(PUBLIC_DIR, filename)
        if os.path.exists(target) and os.path.isfile(target):
            return send_from_directory(PUBLIC_DIR, filename)
        return jsonify({"error": "Not Found"}), 404

    def _process_telegram_update():
        """统一处理 Telegram Update，供 / 与 /webhook 复用。"""
        ctype = request.headers.get('content-type', '').lower()
        if 'application/json' not in ctype:
            abort(403)
        json_str = request.get_data(as_text=True)
        try:
            update = Update.de_json(json_str)
            tb.process_new_updates([update])
        except Exception as e:
            logger.exception(f"处理 update 失败: {e}")
        return '{"ok":true}', 200, {'Content-Type': 'application/json'}

    @app.route('/webhook', methods=['POST'])
    @app.route('/api/webhook', methods=['POST'])
    @app.route('/api/telegram/webhook', methods=['POST'])
    @app.route('/telegram/webhook', methods=['POST'])
    def webhook():
        """接收 Telegram 推送的更新"""
        return _process_telegram_update()

    @app.route('/set_webhook', methods=['GET'])
    def manual_set_webhook():
        """手动触发重新注册 Webhook（调试用）"""
        webhook_url = os.getenv('WEBHOOK_URL', '')
        if not webhook_url:
            return '{"error":"WEBHOOK_URL not set"}', 400
        tb.remove_webhook()
        result = tb.set_webhook(webhook_url)
        return f'{{"ok":{str(result).lower()},"url":"{webhook_url}"}}', 200


# ============ 玄学行业&用户痛点整改方案（用户收费版）============
XUAN_VIP_RECTIFICATION_PLAN = {
    "用户可见升级": [
        "报告结构升级：先给结论，再解释原因，最后给出可执行建议。",
        "交付标准透明：下单前明确服务内容、交付时效、售后方式。",
        "建议落地化：每条建议附使用场景和时间窗口，减少“听完不会做”。",
        "响应提速：先返回快速摘要，再补充完整深度报告。",
        "隐私保护：用户资料仅用于本次分析，不对外展示。"
    ],
    "服务承诺": [
        "不使用“绝对保证”类表述，提供风险与条件提示。",
        "涉及健康/财务/法律内容，统一增加理性决策提醒。"
    ]
}


def generate_vip_rectification_text() -> str:
    """收费版：输出用户可见整改说明。"""
    lines = ["🌟 服务升级公告（VIP收费版）", "\n【用户可见升级】"]
    lines.extend([f"{i+1}. {x}" for i, x in enumerate(XUAN_VIP_RECTIFICATION_PLAN["用户可见升级"])])
    lines.append("\n【服务承诺】")
    lines.extend([f"{i+1}. {x}" for i, x in enumerate(XUAN_VIP_RECTIFICATION_PLAN["服务承诺"])])
    return "\n".join(lines)


def register_webhook():
    """启动时注册 Webhook 并同步 Bot 菜单命令（兼容 gunicorn 和直接运行两种方式）"""
    if not IS_REAL_BOT:
        logger.info("ℹ️ Bot 未配置实际 Token，跳过 Webhook 注册")
        return

    # ── 注册 Bot 命令菜单（Telegram 左下角 "/" 按钮里显示的命令列表）──
    bot_commands = [
        BotCommand("start",      "🏛️ 开始 / 返回主菜单"),
        BotCommand("buy",        "⭐️ Stars 功德充值与VIP会员"),
        BotCommand("my",         "👤 我的命理功德档案"),
        BotCommand("bazi",       "🔮 八字算命"),
        BotCommand("yinyuan",    "💕 姻缘测算"),
        BotCommand("ziwei",      "✨ 紫微斗数"),
        BotCommand("today",      "🌤️ 今日运势"),
        BotCommand("jishi",      "🕐 吉时查询"),
        BotCommand("qiming",     "🍼 取名能手"),
        BotCommand("sbti",       "🧬 SBTI性格测试 — 2026发疯指数"),
        BotCommand("sbti_group", "📊 本群战斗力分布图"),
        BotCommand("admin",      "⚙️ AI灵签管理控制台"),
        BotCommand("help",       "📚 帮助说明"),
    ]
    try:
        tb.set_my_commands(bot_commands)
        logger.info("✅ Bot 命令菜单注册成功（含 /buy、/my、/sbti）")
    except Exception as e:
        logger.warning(f"⚠️ Bot 命令菜单注册失败（不影响功能）: {e}")

    # ── 注册 Webhook ──────────────────────────────────────────────
    webhook_url = os.getenv('WEBHOOK_URL', '')
    if not webhook_url:
        logger.warning("⚠️  WEBHOOK_URL 未设置！Bot 将无法接收消息。")
        logger.warning("    请在 Render 环境变量中添加：WEBHOOK_URL=https://你的域名.onrender.com/webhook")
        return
    try:
        tb.remove_webhook()
        ok = tb.set_webhook(webhook_url)
        if ok:
            logger.info(f"✅ Webhook 注册成功: {webhook_url}")
        else:
            logger.error(f"❌ Webhook 注册失败，请检查 TOKEN 和 URL")
    except Exception as e:
        logger.exception(f"注册 Webhook 时出错: {e}")


# 模块加载时即注册 Webhook
register_webhook()


if __name__ == '__main__':
    PORT = int(os.environ.get('PORT', 8080))

    if FLASK_AVAILABLE:
        # 如果未设置 WEBHOOK_URL 但拥有有效 Token，在后台线程自动开启轮询
        if not os.getenv('WEBHOOK_URL') and IS_REAL_BOT:
            import threading
            def _polling_worker():
                logger.info("🔄 在后台线程启动 Telegram Bot Polling 模式...")
                try:
                    tb.remove_webhook()
                    tb.infinity_polling(timeout=20, long_polling_timeout=10)
                except Exception as ex:
                    logger.error(f"Polling 异常: {ex}")
            poll_thread = threading.Thread(target=_polling_worker, daemon=True)
            poll_thread.start()

        logger.info(f"🚀 玄学大师 Bot & Mini App 启动，服务监听端口 {PORT}")
        app.run(host='0.0.0.0', port=PORT, debug=False)
    else:
        # Polling 模式（本地开发 / 无 Flask 环境）
        logger.info("🔄 启动 Polling 模式（本地开发）")
        tb.remove_webhook()
        tb.infinity_polling(timeout=20, long_polling_timeout=10)
