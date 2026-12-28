// src/data/clientBuffMechanicsDb.js
// Runtime mechanic overrides (v3.8.12 base + v4.0.8 S3-1 matrix cycle values)

export const CLIENT_MATRIX_40_BUFFS = {
  buff_38: {
    id: 'buff_38',
    name: '算力支援',
    ft: 128,
    bucket: 6,
    isSpecialBuff: true,
    maxUsesPerPhase: 2,
    requiredSupportRoleCount: 3,
    allTakenPct: 45,
    // [Client Verified 4.0.8: newtowerbuff[38], Param[10].f12 (42 limited 5★), Lvl20.f10=2]
    noteZh: "特殊迴路「算力支援」：消耗3名未消耗疲勞值且未上場之限定五星共鳴者全部疲勞，敵人受到傷害最終提升 45%（每期最多 2 次，與常規矩陣增益互斥）。"
  },
  buff_43: {
    id: 'buff_43',
    name: '通用強化',
    ft: 128,
    bucket: 6,
    allTakenPct: 20,
    skillTakenPct: 20,
    // [Client Verified 4.0.8: newtowerbuff[43]]
    noteZh: "敵人受到傷害最終提升 20%，敵人受到共鳴技能傷害最終提升 20%（FT=128 bucket 6，遇 W1/W2/W4 敵方 FT=128 易傷須同區相加）。"
  },
  buff_44: {
    id: 'buff_44',
    name: '諧度破壞強化',
    ft: 127,
    bucket: 6,
    tuneShiftTeamDmgPct: 25,
    hengxieTeamDmgPct: 20,
    hengxieSelfDmgPct: 30,
    zhenxieDmgPct: 30,
    durationSec: 30,
    // [Client Verified 4.0.8: newtowerbuff[44]]
    noteZh: "諧度·偏移全隊+25%(30s)；恆諧·偏移全隊+20%、自身+30%(30s)；震諧·偏移+30%(30s)，皆屬攻方 FT=127 bucket 6。"
  },
  buff_45: {
    id: 'buff_45',
    name: '基礎傷害強化',
    ft: 127,
    bucket: 6,
    shieldDmgPct: 25,
    shieldWindowSec: 2,
    echoDmgPct: 65,
    concertoDmgPct: 25,
    concertoWindowSec: 30,
    // [Client Verified 4.0.8: newtowerbuff[45]]
    noteZh: "護盾(+25%, 2s)、聲骸(+65%)、同奏(+25%, 30s；較 3.8 之 55% 調降)，皆屬攻方 FT=127 bucket 6 同區相加。"
  },
  buff_46: {
    id: 'buff_46',
    name: '異常效應強化',
    ft: 128,
    bucket: 6,
    anomalyTakenPct: 25,
    jubaoAbnormalTakenPct: 80,
    durationSec: 30,
    // [Client Verified 4.0.8: newtowerbuff[46]]
    noteZh: "附加異常效應目標受傷最終+25%(30s)；敵人受到【聚爆效應】異常傷害最終+80%（由 3.8 霜漸效應轉為聚爆效應），歸入敵方 FT=128 同區相加。"
  }
};

export const CLIENT_MATRIX_38_BUFFS = {
  buff_39: {
    id: 'buff_39',
    name: '異常效應強化',
    ft: 128,
    bucket: 6,
    anomalyTakenPct: 25,
    frostbiteAbnormalTakenPct: 80,
    frostbiteFilterCond: '17:0#1003',
    durationSec: 30,
    // [Client Verified: 9101002222 (+25% 30s FT=128) + 9101002223 (+80% FT=128 cond=17 0#1003 僅限霜漸異常傷害)]
    noteZh: "9101002223 (cond=17, 0#1003) +80% 僅對【霜漸效應】異常傷害生效，普通冷凝技能僅吃 9101002222 的 +25% (1.25x 非 2.05x)，且歸入敵方 FT=128 同區相加。"
  },
  buff_40: {
    id: 'buff_40',
    name: '基礎傷害強化',
    ft: 127,
    bucket: 6,
    shieldDmgPct: 25,
    shieldWindowSec: 2,
    echoDmgPct: 65,
    concertoDmgPct: 55,
    concertoWindowSec: 30,
    // [Client Verified: 9101002275 (護盾2s +25%) + 9101002271 (聲骸+65%) + 9101002274 (同奏30s +55%) 皆為 FT=127 bucket 6 同區相加]
    noteZh: "護盾(+25%, 2s)、聲骸(+65%)、同奏(+55%, 30s) 同屬攻方 FT=127 bucket 6 必須相加（聲骸全滿 2.45x 非 2.75x，共解 1.80x 非 1.9375x），護盾僅持續2秒。"
  },
  buff_41: {
    id: 'buff_41',
    name: '諧度破壞強化',
    ft: 127,
    bucket: 6,
    tuneShiftTeamDmgPct: 25,
    zhenxieOwnerDmgPct: 30,
    durationSec: 30,
    // [Client Verified: 9101002284 (+25% 30s) + 9101002282 (+30% 30s) 皆為 FT=127 bucket 6]
    noteZh: "偏移全隊+25% (9101002284, stk=1) 與震諧自身+30% (9101002282) 皆屬攻方 FT=127 bucket 6，單算 1.55x 正確，但與 W3 無冠者 (+40% FT=127) 須同區相加 (1.95x)。"
  },
  buff_42: {
    id: 'buff_42',
    name: '通用強化',
    ft: 128,
    bucket: 6,
    allTakenPct: 20,
    libTakenPct: 20,
    // [Client Verified: 9101002102 (+20% FT=128) + 9101002101 (+20% 共解 FT=128)]
    noteZh: "通用+20% (9101002102) 與共鳴解放+20% (9101002101, cond=12 cp=4) 皆屬敵方 FT=128 bucket 6，遇 W2/W4 敵方 FT=128 易傷時須同區相加。"
  }
};

// [Client Verified] Echo Set overrides (3pc/5pc/2pc self vs support exact client stats)
export const CLIENT_ECHO_SET_EXACT_OVERRIDES = {
  3:  { self5: { elemDmgPct: 40, elemByAttr: { '導電': 40 } }, support5: { elemDmgPct: 40, elemByAttr: { '導電': 40 } } }, // 徹空冥雷: 重擊+15%(30000003003) + 共技+15%(30000003004) + 2pc 10% = 40%
  8:  { self5: { er: 10 }, support5: { er: 10, teamAtkPct: 22.5 } }, // 輕雲出月: 延奏+22.5%僅限下位登場隊友
  9:  { self5: { atkPct: 30 }, support5: { atkPct: 30 } }, // 不絕餘音: 2pc 10% + 5pc 駐場滿4層(5%*4=20%) = 30%
  12: { self5: { elemDmgPct: 10, elemByAttr: { '湮滅': 10 } }, support5: { elemDmgPct: 10, elemByAttr: { '湮滅': 10 }, teamElemDmgPct: 15 } }, // 幽夜隱匿之帷: 延奏15%僅限下位登場隊友
  13: { self5: { atkPct: 20, er: 10 }, support5: { atkPct: 20, er: 10, teamAtkPct: 20 } }, // 高天共奏之曲: 協同暴擊全隊+20%攻 (31000013003)
  24: { self5: { elemDmgPct: 10, elemByAttr: { '衍射': 10 } }, support5: { elemDmgPct: 10, elemByAttr: { '衍射': 10 }, teamAtkPct: 30 } }, // 逆光躍彩之約: 延奏+30%攻僅限下位登場隊友
  26: { self5: { elemDmgPct: 40, elemByAttr: { '衍射': 40 }, basicDmgPct: 40 }, support5: { elemDmgPct: 40, elemByAttr: { '衍射': 40 }, basicDmgPct: 40 } }, // 流金溯真之式: 31000026013 單層+40%普攻 (非120%)
  28: { self5: { elemDmgPct: 20, elemByAttr: { '熱熔': 20 } }, support5: { elemDmgPct: 20, elemByAttr: { '熱熔': 20 }, teamElemDmgPct: 25 } }, // 斑駁粉飾之沫: 延奏+25%熱熔僅限下位登場隊友
  30: { self5: { elemDmgPct: 20, elemByAttr: { '冷凝': 20 }, critRate: 25 }, support5: { elemDmgPct: 20, elemByAttr: { '冷凝': 20 }, teamElemDmgPct: 25 } }, // 雪落無聲之願: elemByAttr 冷凝 20%
  31: { self5: { atkPct: 10, tuneAmp: 20 }, support5: { atkPct: 10, tuneAmp: 20, teamTuneAmp: 20 } }, // 剪心輯夢之影: 31000031002 全隊諧度破壞增幅+20
  37: { self5: { elemDmgPct: 20, elemByAttr: { '導電': 20 } }, support5: { elemDmgPct: 20, elemByAttr: { '導電': 20 }, teamElemDmgPct: 25 } }, // 鏡影流電之瞬: 延奏+25%導電僅限下位登場隊友
  39: { self5: { elemDmgPct: 10, elemByAttr: { '熱熔': 10 } }, support5: { elemDmgPct: 10, elemByAttr: { '熱熔': 10 }, teamAtkPct: 40 } }, // 血棘權欲之路: 自身治療+恆諧·偏移 → 延奏給下位登場角色+40%攻 (hengxie閘門於 parseEchoSetMods)
  40: { self5: { healPct: 10 }, support5: { healPct: 10 } } // 心懷明日之誓: 動態依共鳴效率 0.1%→0.01% 全隊全屬傷 (上限25%)，於 computeCharEffectiveStats 精算
};

// [Client Verified] Main Echo overrides (self passive, character gate, element-gated Outro)
export const CLIENT_MAIN_ECHO_EXACT_OVERRIDES = {
  722:    { activeSelf: { allDmgPct: 10 }, activeTeam: { allDmgPct: 10 } }, // 鳴鐘之龜: 鳴鐘之盾 15s +10%全傷
  200131: { outroNext: { elemAttr: '冷凝', teamElemDmgPct: 12 } }, // 格洛獁圖: 僅限冷凝+12%
  200149: { self: {} }, // 封庭械囿: +10%治療加成 (非輸出面板)
  200154: { outroNext: { elemAttr: '導電', teamElemDmgPct: 12 } }, // 絕息魄: 僅限導電+12%
  280012: { activeSelf: { skillDmgPct: 16 } }, // 角: 15s 光陰之祝 +16%共技
  280013: { self: { atkPct: 10, er: 10 }, outroNext: { teamAtkPct: 10 } }, // 無歸的謬誤: 280013010 全隊+10%攻不重複疊加為20%
  280014: { self: { elemDmgPct: 12, elemByAttr: { '冷凝': 12 }, skillDmgPct: 12 } }, // 異構武裝: 290001001/290001013
  280015: { self: { elemDmgPct: 12, elemByAttr: { '熱熔': 12 }, basicDmgPct: 12 } }, // 嘆息古龍: 290001002/290001011
  280016: { self: {} }, // 赫卡忒: 首位+40%協同攻擊傷 (290001015 ct=17)
  280025: { self: { elemDmgPct: 12, elemByAttr: { '冷凝': 12 } } }, // 夢魘·輝螢軍勢: 冷凝+12% + 協同+30%
  280026: { self: { elemDmgPct: 10, elemByAttr: { '氣動': 10 } }, roleBonus: { roles: ['卡提希婭', '風主', '漂泊者·氣動'], elemDmgPct: 10, elemByAttr: { '氣動': 10 } } }, // 芙露德莉斯: 通用10%+卡提/風主額外10%
  280027: { self: { elemDmgPct: 12, elemByAttr: { '冷凝': 12, '氣動': 12 } } }, // 夢魘·凱爾匹: 單元素+12% (非24%)
  280037: { roleOnly: ['愛彌斯'], self: { libDmgPct: 25 } }, // 辛吉勒姆: 僅愛彌斯+25%共解
  280040: { outroNext: { elemAttr: '熱熔', teamElemDmgPct: 12 } }, // 共鳴迴響·達妮婭: 僅限熱熔+12%
  280041: { roleOnly: ['露西', '蕾貝卡'], self: { critRate: 15 } }, // 夢魘亞當·碎骨: 僅露西/蕾貝卡+15%暴率
  280044: { self: { elemDmgPct: 10, elemByAttr: { '氣動': 10 } }, requireCaps: ['jixie'], condSelf: { elemDmgPct: 10, elemByAttr: { '氣動': 10 } } }, // 天傀劫煞: 常駐10%+集諧額外10%
  280045: { self: { elemDmgPct: 10, elemByAttr: { '導電': 10 } }, requireCapsAny: ['dianci', 'concerto'], condSelf: { elemDmgPct: 10, elemByAttr: { '導電': 10 } } }, // 共鳴迴響·天演溯心: 常駐10%+電磁/同奏額外10%
  280046: { self: { elemDmgPct: 12, elemByAttr: { '衍射': 12 } } }, // 刻托: 首位+12%衍射
  280047: { self: {} }, // 波萊莫斯: 15s內延奏下位登場角色攻擊+10%（由 buffEngine.js MAIN_ECHO_EXACT_OVERRIDES_DB 單一來源計入 echo15s，避免重複計算）
  280048: { self: { er: 10 } }, // 共鳴迴響·沙多里斯: 首位+10%共鳴效率
  200163: { self: { elemDmgPct: 12, elemByAttr: { '氣動': 12 }, basicDmgPct: 12 } }, // 沉艦聖女: 首位氣動+12%+普攻+12%
  200164: { self: { elemDmgPct: 12, elemByAttr: { '氣動': 12 }, basicDmgPct: 12 } } // 沉艦聖女·破損: 首位氣動+12%+普攻+12%
};

// [Client Verified] Weapon exact R1..R5 overrides (fixing removeOnSwitch, team leakage, stack multipliers, and binary/text mismatches)
const R_SCALE = (v1, v5) => [0, 1, 2, 3, 4].map(i => Number((v1 + (v5 - v1) * (i / 4)).toFixed(4)));
export const CLIENT_WEAPON_EXACT_OVERRIDES = {
  21030056: { removeOnSwitch: false }, // 蜃影: f19=2為2層上限，非切人移除
  21020107: { removeOnSwitch: true, self: { atkPct: R_SCALE(12, 24), elemDmgPct: R_SCALE(70, 140), elemAttr: '導電' }, team: { teamElemDmgPct: R_SCALE(24, 48), elemAttr: '導電' } }, // 沉冥: 悵念30%+40%=70%..140% (與羈念24%..48%互斥)
  21020046: { removeOnSwitch: false, self: { skillDmgPct: R_SCALE(10, 26), elemAmpPct: R_SCALE(10, 26), elemAttr: '氣動' }, team: { teamElemAmpPct: R_SCALE(10, 26), elemAttr: '氣動' } }, // 血誓盟約: 110019013/14 氣動隊友+10%..26%加深
  21020026: { removeOnSwitch: true }, // 裁春: 110010016 切人提前結束
  21020015: { removeOnSwitch: false }, // 千古洑流: f19=2為2層上限，非切人移除
  21010016: { removeOnSwitch: false }, // 蒼鱗千嶂: f19=2為2層上限，非切人移除
  21050045: { removeOnSwitch: false, self: { atkPct: R_SCALE(24, 42), basicDmgPct: R_SCALE(12, 18) }, team: {} }, // 玻色星儀: 無全隊普攻加成
  21050056: { removeOnSwitch: true, self: { atkPct: R_SCALE(12, 24), basicDmgPct: R_SCALE(40, 80), resShredPct: R_SCALE(12, 24), elemAttr: '湮滅' }, team: {} }, // 海的呢喃: 自身無視湮滅抗性，非全隊減抗
  21050046: { removeOnSwitch: false, self: { atkPct: R_SCALE(12, 24), basicDmgPct: R_SCALE(42, 84), heavyDmgPct: R_SCALE(42, 84), anomalyAmpPct: R_SCALE(30, 60) }, team: { teamAnomalyAmpPct: R_SCALE(30, 60) } }, // 和光回唱: 3層14%..28%*3=42%..84% + 光噪加深30%..60%
  21050026: { removeOnSwitch: false, self: { atkPct: R_SCALE(12, 24), basicDmgPct: R_SCALE(52, 104) }, team: {} }, // 瓊枝冰綃: 前台3層36%..72%與後台52%..104%互斥，不可相加為64%..128%
  21050016: { removeOnSwitch: false, self: { allDmgPct: R_SCALE(12, 24), atkPct: R_SCALE(48, 96) }, team: {} }, // 掣傀之手: 前台24%..48%+後台額外24%..48%=48%..96%
  21030026: { removeOnSwitch: false, self: { atkPct: R_SCALE(12, 24), elemDmgPct: R_SCALE(24, 48), elemAttr: '氣動', resShredPct: R_SCALE(10, 16) }, team: { teamResShredPct: R_SCALE(10, 16), elemAttr: '氣動' } }, // 林間的詠嘆調: 110023013 氣動減抗10%..16%
  21010076: { removeOnSwitch: true, self: { allDmgPct: R_SCALE(12, 24), critDmg: R_SCALE(24, 48), heavyCritRate: R_SCALE(12, 24), heavyIgnoreDefPct: R_SCALE(30, 50) }, team: {} }, // 千般渡: 修正全技能與重擊無視防禦雙重計算，補齊heavyCritRate 12%..24%
  21040064: { self: { atkPct: R_SCALE(9, 15), defPct: R_SCALE(9, 15) } }, // 駭行: 補齊3層鐵甲攻擊+9%..15%
  21030104: { self: { atkPct: R_SCALE(9, 18), heavyDmgPct: R_SCALE(9, 18) } }, // 陽焰: R1 110031006 pv=225*4=9% (非8.8%)
  21030064: { self: { atkPct: R_SCALE(9, 24) } }, // 飛逝: R1 110002706 pv=300*3=9%
  21040066: { self: { atkPct: R_SCALE(12, 24), echoAmpPct: R_SCALE(32, 64), ignoreDefPct: R_SCALE(10, 20), ignoreDefElem: '氣動' } }, // 昭日譯註: 無視防禦限氣動傷害
  21020106: { self: { atkPct: R_SCALE(12, 24), elemDmgPct: R_SCALE(56, 112), elemAttr: '氣動', ignoreDefPct: R_SCALE(10, 20), ignoreDefElem: '氣動' } }, // 雲琅: 無視防禦限氣動傷害
  21050126: { removeOnSwitch: false, self: { atkPct: R_SCALE(12, 24), basicDmgPct: R_SCALE(12, 24) }, requireCapsAny: ['hengxie', 'zhenxie'], condSelf: { elemDmgPct: R_SCALE(24, 48), elemAttr: '熱熔', allDmgPct: R_SCALE(24, 48) }, condTeam: { teamElemDmgPct: R_SCALE(24, 48) } }, // 魘欲 (安娜專武): 恆諧/震諧偏移後自身熱熔+24~48%、全隊造傷+24~48%
  21030086: { removeOnSwitch: false, self: { hpPct: R_SCALE(12, 24), atkPct: R_SCALE(20, 40) }, team: { teamAtkPct: R_SCALE(20, 40) } }, // 喵嗚 (露希爾專武): 生命+12~24%、3層殘耀消耗全隊攻擊+20~40%
  21010114: { removeOnSwitch: false, self: { libDmgPct: R_SCALE(12, 24) }, team: {} } // 舊齒 (卡卡羅4★): 僅常駐共解+12~24% (避免無法地帶100%暴率外洩)
};

// [Client Verified] Character capability/tag & kit-level bug overrides
export const CLIENT_ROLE_BUFF_OVERRIDES = {
  // Tags / Mechanics overrides verified by Carbon + Argon
  tags: {
    '琳奈': { zhenxie: true, jixie: true },
    '清宵': { jixie: true },
    '達妮婭': { jixie: true, jubeo: true, anomaly: true },
    '愛彌斯': { zhenxie: true, jubeo: true, anomaly: true, shield: false }, // S5 10分CD瀕死盾非戰鬥常駐護盾
    '卡提希婭': { anomaly: true, fengshi: true, shield: false }, // S5 10分CD瀕死盾非戰鬥常駐護盾
    '夏空': { anomaly: true, guangzao: true, fengshi: true, shield: false }, // 固有1僅自身共解4s不可繼承護盾，不賦予全隊護盾標籤
    '莉莉': { shield: false }, // 固有2 5分CD瀕死盾非戰鬥常駐護盾
    '露西': { haipo: true, shield: false }, // S0~S4無護盾 (僅S5受擊)
    '維里奈': { shield: false }, // 固有1 10分CD瀕死盾非戰鬥常駐護盾
    '千咲': { anomaly: true, xuyan: true, shield: false },
    '奧古斯塔': { shield: true, selfShieldOnly: true }, // 自身專屬護盾，切換角色不繼承
    '尤諾': { shield: true, selfShieldOnly: true }, // 固有1/S4 自身專屬護盾，切換角色不繼承
    '景燃': { shield: true, selfShieldOnly: true }, // 自身專屬護盾，切換角色不繼承
    '淵武': { shield: true, shieldMinRc: 4 }, // 僅S4「揮剛猛之拳」提供全隊護盾，S0~S3無護盾
    '布蘭特': { shield: true, teamShield: true },
    '桃祈': { shield: true, teamShield: true },
    '鑒心': { shield: true, teamShield: true },
    '風主': { anomaly: true, fengshi: true },
    '漂泊者·氣動': { anomaly: true, fengshi: true },
    '雷主': { anomaly: true, dianci: true },
    '漂泊者·導電': { anomaly: true, dianci: true },
    '光主': { anomaly: true, guangzao: true },
    '漂泊者·衍射': { anomaly: true, guangzao: true },
    '安娜': { hengxie: true, zhenxie: true, shield: false },
    '露希爾': { zhenxie: false, hengxie: false, shield: false }
  },
  // Specific character Inherent/RC fixes (eliminating self-to-team leakage & wrong regex scaling)
  charOverrides: {
    '嘉貝莉娜': {
      fixInhTriggered: (m) => { m.atkPct += 20; }, // Burning Drive (+20% ATK), 保留固有1 20%傷害加深
      fixRcTriggered: (m, rc) => {
        if (rc >= 4) {
          m.allDmgPct = Math.max(0, m.allDmgPct - 40);
          m.elemDmgPct += 20;
          m.teamElemDmgPct = 20;
        }
      }
    },
    '景燃': {
      // 幽而復明/陽變陰合/禍兮福兮動態計算於 computeCharEffectiveStats，此處無需硬編上限
      fixInhTriggered: () => {}
    },
    '西格莉卡': {
      fixInhTriggered: (m) => {
        m.amplifyPct = Math.max(m.amplifyPct || 0, 60); // 天賦/固有全傷加深 +60% (Innate Gift)
      }
    },
    '露西': {
      fixInhTriggered: (m) => {
        m.elemDmgPct += 65; // Algorithm Compaction: +65% 衍射傷害加成
        m.heavyAmpPct += 35; // Overlimit: +35% 重擊傷害加深
        m.defShredPct += 5; // Breach Protocol: 減防 5%
        m.vulnPct += 5; // Cyberware Malfunction: 易傷 5%
      }
    },
    '尤諾': {
      fixInhTriggered: (m) => {
        m.amplifyPct = Math.max(m.amplifyPct || 0, 40); // 蒼白死光的祝頌 10層 +40% 全傷加深
      }
    },
    '琳奈': {
      fixInhTriggered: (m) => {
        m.vulnPct = Math.max(m.vulnPct || 0, 57.6); // 光譜解析 (集諧干涉) 易傷 +57.6%
        m.allDmgPct = Math.max(m.allDmgPct || 0, 48); // Prismatic Overblast +24% 與 Attendance Exemption Protocol +24%
      },
      fixRcPassive: (m) => { m.elemDmgPct = 0; }, // S3 +55%限單招加色混合
      fixRcTriggered: (m, rc) => {
        m.elemDmgPct = 0; // S3 不得寫入全招式衍射加成
        if (rc >= 2) { m.amplifyPct += 25; m.teamAmplifyPct += 25; }
      }
    },
    '清宵': {
      fixInhTriggered: (m) => {
        m.vulnPct = Math.max(m.vulnPct || 0, 38.4); // 引劍破萬法 (集諧干涉) 易傷 +38.4%
      }
    },
    '秧秧·玄翎': {
      fixInhTriggered: () => {} // 羽誓 +150% 與 絕息/流嵐 +160% 僅限蒼劍式/羽劍式/釋羽風落/湮象風華，已於 calcRealSkillDamage 限定；Undulating Mist 為隊友機制非通用常駐
    },
    '千咲': {
      fixRcTriggered: (m, rc) => {
        if (rc >= 2) { m.resShredPct = Math.max(m.resShredPct, 10); }
        if (rc >= 6) {
          // S2 +50%全屬傷 (elemDmgPct:50) 與 S6 40%易傷 (vulnPct:40) + 異常加深30% (anomalyAmpPct/teamAnomalyAmpPct:30) 分離
          m.allDmgPct = Math.max(0, m.allDmgPct - 50);
          m.elemDmgPct = Math.max(m.elemDmgPct, 50);
          m.vulnPct = Math.max(m.vulnPct || 0, 40);
          m.anomalyAmpPct = Math.max(m.anomalyAmpPct || 0, 30);
          m.teamAnomalyAmpPct = Math.max(m.teamAnomalyAmpPct || 0, 30);
        }
      }
    },
    '贊妮': {
      fixInhTriggered: (m) => {
        // 共鳴技能《無眠守望·斬棘》：自身直接造成的【光噪效應】傷害加深 20%，僅限光噪效應與雙標籤招式
        m.anomalyAmpPct = Math.max(m.anomalyAmpPct || 0, 20);
      }
    },
    '卡提希婭': {
      fixInhTriggered: (m) => {
        // 移除大招單招誤寫全域 amplifyPct:20；固有2提供60%全傷；顯化·神權之意提供50%風蝕效應加深
        m.amplifyPct = 0;
        m.allDmgPct = Math.max(m.allDmgPct || 0, 60);
        m.anomalyAmpPct = Math.max(m.anomalyAmpPct || 0, 50);
      },
      fixRcTriggered: (m, rc) => {
        m.amplifyPct = 0;
        if (rc >= 4) m.teamElemDmgPct = Math.max(m.teamElemDmgPct || 0, 20);
      }
    },
    '陸·赫斯': {
      fixInhTriggered: (m) => {
        m.teamAtkPct = 0; // 固有2 25%攻僅限陸·赫斯自身
        m.amplifyPct = Math.max(m.amplifyPct, 30);
      },
      fixRcTriggered: (m, rc) => {
        if (rc >= 2) m.amplifyPct += 30; // S2 額外+30%加深
      }
    },
    '奧古斯塔': {
      fixRcPassive: (m, rc) => {
        const stacks = rc >= 6 ? 4 : (rc >= 1 ? 2 : 0);
        m.critRate = stacks * 20;
        m.critDmg = rc >= 2 ? stacks * 15 : 0;
        m.elemDmgPct = Math.max(m.elemDmgPct, stacks * 15);
        m.teamAtkPct = 0; // S4 僅在 triggered 計算一次
      },
      fixRcTriggered: (m, rc) => {
        const stacks = rc >= 6 ? 4 : (rc >= 1 ? 2 : 1);
        m.critRate = rc >= 1 ? stacks * 20 : 0;
        m.critDmg = rc >= 2 ? stacks * 15 : 0;
        // S0 首層 +15% 已於 getCharInherentMods 計入，此處僅補額外層數避免重複
        m.elemDmgPct = Math.max(0, (stacks - 1) * 15);
        m.atkPct = rc >= 4 ? 20 : 0;
        m.teamAtkPct = rc >= 4 ? 20 : 0;
      }
    },
    '露帕': {
      fixInhTriggered: (m, rc) => {
        if (rc >= 3) { m.resShredPct = 0; m.teamResShredPct = 0; } // S3 取代固有2 15%減抗，避免重複成30%
      }
    },
    '弗洛洛': {
      fixInhTriggered: (m) => { m.critDmg = Math.max(m.critDmg, 60); },
      fixRcTriggered: (m, rc) => {
        m.teamElemDmgPct = rc >= 4 ? 20 : 0; // S6 站場+60%湮滅不得外洩至全隊
      }
    },
    '心': {
      fixRcPassive: (m) => { m.allDmgPct = 0; } // 避免與 rcTriggered S4 +20%重複疊為40%
    },
    '達妮婭': {
      fixRcPassive: (m) => { m.resShredPct = 0; m.teamResShredPct = 0; },
      fixRcTriggered: (m, rc) => {
        m.resShredPct = rc >= 2 ? 10 : 0;
        m.teamResShredPct = 0; // S2 熱熔無抗限自身
      }
    },
    '愛彌斯': {
      fixInhTriggered: (m) => { m.critDmg = Math.max(m.critDmg, 60); },
      fixRcTriggered: (m, rc) => {
        m.critDmg = 0; // S3 僅簡化固有2觸發，不額外+60%
        m.teamCritDmg = 0; // 不得外洩至隊友
        if (rc >= 6) {
          m.libVulnPct = 0;
          m.libAmpPct = Math.max(m.libAmpPct, 40); // p=16 易傷乘區 (由 verify 檢核)
        }
      }
    },
    '洛瑟菈': {
      fixRcTriggered: (m, rc, modeOverride) => {
        m.amplifyPct = 0; // S2 +80% 僅限霜漸異常傷害，非全技能加深
        m.teamAmplifyPct = 0;
        if (modeOverride === 'echo') {
          m.teamAnomalyAmpPct = 0;
          m.teamResShredPct = 0;
        } else {
          m.echoDmgPct = 0;
          m.teamEchoDmgPct = 0;
          if (rc >= 2) m.teamAnomalyAmpPct = Math.max(m.teamAnomalyAmpPct || 0, 80);
        }
      }
    },
    '莫特斐': {
      fixRcTriggered: (m) => { m.critDmg = 0; } // S3 +30% 暴傷僅限共鳴解放加強音
    },
    '秧秧': {
      fixRcPassive: (m) => { m.elemDmgPct = 0; }, // S4 +95% 限空中攻擊釋羽
      fixRcTriggered: (m) => { m.elemDmgPct = 0; }
    },
    '凌陽': {
      fixRcTriggered: (m, rc) => {
        m.basicDmgPct = rc >= 3 ? 20 : 0; // S6 +100%僅限飛身式後單下普攻
      }
    },
    '守岸人': {
      fixInhTriggered: (m) => { m.er = Math.min(m.er, 10); } // 自身共效+10% (另一10%給漂泊者)
    },
    '秋水': {
      fixRcTriggered: (m) => { m.hpPct = 0; } // S2 霧化分身繼承生命，非本體生命+100%
    },
    '安娜': {
      fixInhTriggered: (m) => {
        // 固有1《生花》雙形態分支二擇一不可重複相加：普攻+40%、諧度破壞增幅+40 (保留先天+10)
        m.basicDmgPct = Math.min(m.basicDmgPct || 0, 40);
        m.tuneAmp = 50;
      },
      fixRcPassive: (m, rc) => {
        m.atkPct = rc >= 4 ? 20 : 0;
        m.allDmgPct = 0;
        m.critDmg = 0;
        m.amplifyPct = 0;
        m.teamAmplifyPct = 0;
        m.teamElemDmgPct = 0;
        m.teamTuneAmp = 0;
      },
      fixRcTriggered: (m, rc) => {
        m.atkPct = rc >= 4 ? 20 : 0;
        m.allDmgPct = 0;
        m.critDmg = 0;
        m.amplifyPct = 0;
        m.teamAmplifyPct = 0;
        m.teamElemDmgPct = 0;
        m.teamTuneAmp = 0;
      }
    },
    '露希爾': {
      fixRcPassive: (m) => {
        m.critRate = 0;
        m.critDmg = 0;
        m.elemDmgPct = 0;
        m.teamCritDmg = 0;
      },
      fixRcTriggered: (m) => {
        m.critRate = 0;
        m.critDmg = 0;
        m.elemDmgPct = 0;
        m.teamCritDmg = 0;
      }
    }
  }
};
