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

const SLOT_DEFINITIONS = [
  { id: '1000', start: '10:00', end: '12:00' },
  { id: '1300', start: '13:00', end: '15:00' },
  { id: '1600', start: '16:00', end: '18:00' },
  { id: '1900', start: '19:00', end: '21:00' }
];

module.exports = { STORE, SERVICES, SLOT_DEFINITIONS };
