const STORE = {
  name: '原点创客空间',
  subtitle: '动手做一点，生活就有一点不同。',
  address: '北京 · 海淀 · 五道口',
  addressNote: '门店筹备中，具体地址与开业时间待公布',
  businessHours: '10:00—22:00（价格与名额仅供演示）',
  phone: '',
  capacity: 8,
  notice: '10:00—22:00 · 正式价格待定',
  isDemo: true
};

const SERVICES = [
  { id: 'bead', name: '拼豆慢时光', subtitle: '从一颗小豆开始，把灵感拼出来', durationMinutes: 120, priceCents: 6800, priceLabel: '演示价', capacity: 8, tag: '轻松入门', color: 'coral', description: '体验含演示图案、基础材料和现场指导。作品完成进度因人而异，熨烫由店员操作；续时与寄存规则正式开业前确认。' },
  { id: 'print-intro', name: '3D 打印初体验', subtitle: '让屏幕里的想象，变成手里的实物', durationMinutes: 120, priceCents: 12800, priceLabel: '演示价', capacity: 6, tag: '探索立体', color: 'teal', description: '认识模型、材料与切片，体验制作流程。打印耗时可能超出到店时段，是否当场取件须由店员确认。' },
  { id: 'laser-intro', name: '激光造物体验', subtitle: '一笔轮廓，留下一件自己的作品', durationMinutes: 120, priceCents: 9800, priceLabel: '演示价', capacity: 6, tag: '定制灵感', color: 'sand', description: '使用门店确认的材料和图案体验设计与装配，激光设备由店员操作。材料、厚度和具体工艺需提前确认。' }
];

// 拼豆产品目录：文案与价格来自门店参考图，均为演示数据，正式开业前需门店确认。
const PRODUCTS = [
  { id: 'bead-flex-3h', serviceId: 'bead', tone: 'sun', name: '【随时到店随时拼】单人拼豆 3 小时', tag: '可叠加可拆用', priceCents: 3290, originalPriceCents: 7200, discount: '4.6 折', sold: '年售 400+', duration: '3 小时', highlights: ['到店随时开拼，3 小时内自由安排', '可分次拆用，也能叠加到下一次'] },
  { id: 'bead-newbie', serviceId: 'bead', tone: 'mint', name: '【新人特惠】拼豆 · 单人半小时尝鲜', tag: '高品质融合豆', priceCents: 850, originalPriceCents: 3000, discount: '2.9 折', sold: '年售 300+', duration: '30 分钟', highlights: ['第一次玩拼豆的入门价', '含高品质融合豆与基础工具'] },
  { id: 'bead-smart-21', serviceId: 'bead', tone: 'sky', name: '智能拼豆板 + 工作日拼豆到 21:00 + VIP 单桌取豆', tag: '智能板', priceCents: 4990, originalPriceCents: 32800, discount: '1.6 折', sold: '年售 100+', duration: '工作日 · 到 21:00', highlights: ['智能拼豆板辅助定位，图案更好落地', 'VIP 单桌取豆，不用来回跑豆墙'] },
  { id: 'bead-daily-21', serviceId: 'bead', tone: 'peach', name: '【天天享】单人畅拼到 21:00 · 楼上 VIP 单桌取豆', tag: '每天可约', priceCents: 3990, originalPriceCents: 24600, discount: '1.7 折', sold: '年售 300+', duration: '当日 · 到 21:00', highlights: ['每天都能用，不限周几', '楼上 VIP 单桌，安静好拼'] },
  { id: 'bead-overnight', serviceId: 'bead', tone: 'night', name: '【通宵爽爽爽】单人拼豆不限量', tag: '可作补充或单独使用', priceCents: 4990, originalPriceCents: 17900, discount: '2.8 折', sold: '年售 100+', duration: '通宵场', highlights: ['不限量拼豆，适合大幅图案', '可单独使用，也可作为补充包'] }
];

const SLOT_DEFINITIONS = [
  { id: '1000', start: '10:00', end: '12:00' },
  { id: '1300', start: '13:00', end: '15:00' },
  { id: '1600', start: '16:00', end: '18:00' },
  { id: '1900', start: '19:00', end: '21:00' }
];

module.exports = { STORE, SERVICES, PRODUCTS, SLOT_DEFINITIONS };
