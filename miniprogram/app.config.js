// 上线前切换为 cloud，并填写已部署 shop 云函数的云环境 ID。
// cloud 模式发生错误时会直接展示错误，绝不会静默使用本地演示数据。
module.exports = { mode: 'demo', cloudEnv: '' };
