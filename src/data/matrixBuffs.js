// src/data/matrixBuffs.js
export const S3_COMPUTE_SUPPORT_WHITELIST = [
  '忌炎', '椿', '吟霖', '今汐', '相里要', '長離', '折枝', '守岸人',
  '洛可可', '珂萊塔', '布蘭特', '菲比', '坎特蕾拉', '夏空', '贊妮', '露帕',
  '卡提希婭', '弗洛洛', '奧古斯塔', '尤諾', '嘉貝莉娜', '仇遠', '千咲', '琳奈',
  '莫寧', '愛彌斯', '陸·赫斯', '西格莉卡', '緋雪', '達妮婭', '蕾貝卡', '露西',
  '洛瑟菈', '秧秧·玄翎', '穗穗', '清宵', '景燃', '心', '鎖暝', '莉莉',
  '安娜', '露希爾'
];

export const S3_COMPUTE_SUPPORT_WHITELIST_SET = new Set(S3_COMPUTE_SUPPORT_WHITELIST);

export const MATRIX_CRISIS_OPERATIVE = {
  '4.0': '蕾貝卡'
};

export const MATRIX_MEDAL_THRESHOLDS = {
  '4.0': [12000, 18000, 26000, 36000, 46000, 56000, 73000]
};

export const COMPUTE_SUPPORT_BUFF = {
  id: 'buff_38',
  dbId: 38,
  isSpecialBuff: true,
  maxUsesPerPhase: 2,
  requiredSupportRoleCount: 3,
  name: '算力支援',
  category: '特殊迴路',
  desc: '消耗3名未消耗疲勞值且未上場之限定五星共鳴者全部疲勞，使敵人受到傷害最終提升45%（每期限2次，與常規矩陣增益互斥）。',
  tags: ['特殊迴路', '算力支援', '棄置3限定']
};

export const MATRIX_SPECIAL_BUFFS_DB = {
  '4.0': [COMPUTE_SUPPORT_BUFF]
};

export const MATRIX_BUFFS_DB = {
  '4.0': {
    version: '4.0',
    label: '4.0 S3-1 心明魘滅 (週期 8)',
    buffs: [
      { id: 'buff_43', dbId: 43, name: '通用強化', category: '通用', desc: '敵人受到傷害最終提升20%，敵人受到共鳴技能傷害最終提升20%。', tags: ['通用', '共技'] },
      { id: 'buff_46', dbId: 46, name: '異常效應強化', category: '效應', desc: '角色附加異常效應時，使目標受到傷害最終提升25%，持續30秒。敵人受到的聚爆效應傷害最終提升80%。', tags: ['效應', '聚爆', '異常'] },
      { id: 'buff_45', dbId: 45, name: '基礎傷害強化', category: '基礎', desc: '角色獲得護盾時，傷害最終提升25%，持續2秒；聲骸技能傷害最終提升65%；角色響應同奏時，造成傷害最終提升25%，持續30秒。', tags: ['護盾', '聲骸', '同奏'] },
      { id: 'buff_44', dbId: 44, name: '諧度破壞強化', category: '諧度', desc: '角色附加諧度·偏移狀態時，全隊傷害最終提升25%，持續30秒；角色附加恆諧·偏移狀態時，全隊傷害最終提升20%、自身傷害最終提升30%，持續30秒；角色附加震諧·偏移時，傷害最終提升30%，持續30秒。', tags: ['諧度', '恆諧', '震諧'] }
    ]
  }
};

export function getMatrixBuffsByVersion(ver = '4.0') {
  return (MATRIX_BUFFS_DB[ver] || MATRIX_BUFFS_DB['4.0']).buffs;
}

export function getSpecialMatrixBuffsByVersion(ver = '4.0') {
  return MATRIX_SPECIAL_BUFFS_DB[ver] || [];
}

export function getMatrixBuffMetaById(buffId, ver = '4.0') {
  if (!buffId) return null;
  const activeNormal = getMatrixBuffsByVersion(ver).find(b => b.id === buffId);
  if (activeNormal) return activeNormal;
  const activeSpecial = getSpecialMatrixBuffsByVersion(ver).find(b => b.id === buffId);
  if (activeSpecial) return activeSpecial;
  for (const v of Object.keys(MATRIX_BUFFS_DB)) {
    const f = MATRIX_BUFFS_DB[v].buffs.find(b => b.id === buffId);
    if (f) return f;
    const sf = (MATRIX_SPECIAL_BUFFS_DB[v] || []).find(b => b.id === buffId);
    if (sf) return sf;
  }
  return null;
}
