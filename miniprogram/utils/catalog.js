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

// 拼豆价目：来自门店价目表（2026-12），image 预留作品/场景图位置，后续补图即可。
const PRODUCTS = [
  { id: 'wd-full', serviceId: 'bead', group: 'weekday', tone: 'sun', name: '工作日单人全天', tag: '全天不限时', priceCents: 9900, meta: '单人 · 全天', image: '/assets/products/工作日担任全天.jpg' },
  { id: 'wd-full-student', serviceId: 'bead', group: 'weekday', tone: 'sun', name: '工作日大学生单人全天', tag: '学生价', priceCents: 8900, meta: '单人 · 全天 · 凭学生证', image: '/assets/products/工作日大学生单人全天.jpg' },
  { id: 'wd-hour', serviceId: 'bead', group: 'weekday', tone: 'mint', name: '工作日一小时', tag: '1 小时', priceCents: 3990, meta: '单人 · 1 小时', image: '/assets/products/工作日一小时.jpg' },
  { id: 'wd-hour-student', serviceId: 'bead', group: 'weekday', tone: 'mint', name: '工作日大学生一小时', tag: '学生价', priceCents: 2990, meta: '单人 · 1 小时 · 凭学生证', image: '/assets/products/工作日大学生一小时.jpg' },
  { id: 'wd-double', serviceId: 'bead', group: 'weekday', tone: 'sky', coversPeople: 2, name: '工作日双人一小时 / 单人两小时', tag: '双人 / 两小时', priceCents: 6580, meta: '2 人 1 小时 或 1 人 2 小时，按份计价', image: '/assets/products/工作日双人一小或单人俩小时.jpg' },
  { id: 'wd-board', serviceId: 'bead', group: 'weekday', tone: 'sky', name: '工作日按豆板定价小板不限时', tag: '按板计价', priceCents: 4680, meta: '小板 · 不限时', image: '/assets/products/按豆板定价·小板不限时.jpg' },
  { id: 'hd-full', serviceId: 'bead', group: 'holiday', tone: 'peach', name: '节假日单人全天', tag: '全天不限时', priceCents: 11900, meta: '单人 · 全天', image: '/assets/products/节假日单人全天.jpg' },
  { id: 'hd-full-student', serviceId: 'bead', group: 'holiday', tone: 'peach', name: '节假日大学生单人全天', tag: '学生价', priceCents: 10900, meta: '单人 · 全天 · 凭学生证', image: '/assets/products/节假日大学生单人全天.jpg' },
  { id: 'hd-hour', serviceId: 'bead', group: 'holiday', tone: 'pink', name: '节假日一小时', tag: '1 小时', priceCents: 4680, meta: '单人 · 1 小时', image: '/assets/products/节假日一小时.jpg' },
  { id: 'hd-hour-student', serviceId: 'bead', group: 'holiday', tone: 'pink', name: '节假日大学生一小时', tag: '学生价', priceCents: 3680, meta: '单人 · 1 小时 · 凭学生证', image: '/assets/products/节假日大学生一小时.jpg' },
  { id: 'hd-double', serviceId: 'bead', group: 'holiday', tone: 'night', coversPeople: 2, name: '节假日双人一小时 / 单人两小时', tag: '双人 / 两小时', priceCents: 9680, meta: '2 人 1 小时 或 1 人 2 小时，按份计价', image: '/assets/products/节假日双人一小时或单人俩小时.jpg' },
  { id: 'hd-board', serviceId: 'bead', group: 'holiday', tone: 'night', name: '节假日按豆板定价小板不限时', tag: '按板计价', priceCents: 5680, meta: '小板 · 不限时', image: '/assets/products/按豆板定价·小板不限时.jpg' },
  { id: 'half-hour', serviceId: 'bead', group: 'extra', tone: 'mint', name: '半小时体验', tag: '入门试玩', priceCents: 990, meta: '单人 · 30 分钟', image: '/assets/products/半小时体验.jpg' },
  { id: 'ironing', serviceId: 'bead', group: 'extra', tone: 'sun', name: '单独代烫', tag: '普通 10 / 特殊 15', priceCents: 1000, meta: '普通烫 ¥10 · 特殊烫 ¥15', image: '/assets/products/单独代烫.jpg' }
];

const PRODUCT_GROUPS = [
  { key: 'weekday', title: '工作日', note: '周一至周五' },
  { key: 'holiday', title: '节假日', note: '周末与法定假日' },
  { key: 'extra', title: '附加服务', note: '可单独选择' }
];

const SLOT_DEFINITIONS = [
  { id: '1000', start: '10:00', end: '12:00' },
  { id: '1300', start: '13:00', end: '15:00' },
  { id: '1600', start: '16:00', end: '18:00' },
  { id: '1900', start: '19:00', end: '21:00' }
];

module.exports = { STORE, SERVICES, PRODUCTS, PRODUCT_GROUPS, SLOT_DEFINITIONS };
