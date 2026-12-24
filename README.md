# 编研部藏书检索系统

基于 React + Vite + Tailwind CSS 的纯前端书目检索站点，收录《编研部藏书名册（核验补全版）》中的 **1948 条**馆藏书目，构建后可直接托管在 GitHub Pages。

## 功能

- 关键词检索：索书号（原表「编号」）、文献名、责任者、出版社、ISBN/ISSN、核验说明等字段，支持指定字段搜索与关键词高亮
- 筛选：在库状态（在库 / 借出）、出版信息核验状态（已核验 / 候选待确认 / 多版本待定 / 有出入 / 存疑未采信 / 未找到）
- 排序：点击表头对任意列升序 / 降序排列（空值自动排在末尾）
- 分页：每页 15 条，支持首尾页、上下页与页码跳转
- 详情弹窗：展示出版社、出版年份、豆瓣链接、ISBN/ISSN、在库状态，以及核验来源、核验说明、候选记录和上海图书馆馆藏记录链接
- 响应式布局：桌面端表格 + 移动端卡片

## 数据说明

- 原始数据：`data/藏书名册（核验补全版）.xlsx` 的「藏书名册（核验补全）」工作表
- 前端数据：`src/data/books.ts`，由 `scripts/build_books.py` 自动生成，**请勿手工编辑**
- 字段映射：
  - 原表「豆瓣信息」列实际为豆瓣条目 URL，页面中以「豆瓣 ↗」链接展示；G 列缺失时回退使用 P 列「豆瓣条目」超链接
  - 「在库状态」原表仅 5 条标注“借出”，其余默认按“在库”处理
  - 「馆藏记录」取自 O 列“查看记录”的超链接地址
  - 原表「编号」即索书号（页面统一显示为「索书号」），存在 1 处重复（编图-735），列表渲染使用内部自增 `id` 作为唯一键
  - 原表「编图－1514」题名缺失，页面显示为“（题名未著录）”
- 共 1948 条有效书目（已剔除原表 6 个空行），核验状态分布：已核验 1192、未找到 408、存疑未采信 243、多版本待定 61、候选待确认 40、有出入 4

### 更新数据

1. 用新的名册覆盖 `data/藏书名册（核验补全版）.xlsx`（保持工作表名「藏书名册（核验补全）」及列顺序不变）
2. 安装依赖并重新生成数据：

   ```bash
   pip3 install openpyxl
   npm run build:data
   ```

3. 本地验证后提交推送即可，GitHub Actions 会自动重新部署。

## 本地开发

```bash
npm install
npm run dev        # 开发服务器 http://localhost:3000
npm run typecheck  # TypeScript 类型检查
npm run build      # 生产构建，产物输出到 dist/
npm run preview    # 本地预览构建产物
```

## 部署到 GitHub Pages

仓库已包含 `.github/workflows/deploy.yml`，推送到 `main` 分支后自动构建并发布。

1. 在 GitHub 新建一个空仓库（例如 `book-catalog`，不要勾选初始化 README）
2. 关联远程仓库并推送：

   ```bash
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```

3. 打开仓库 **Settings → Pages → Build and deployment**，将 **Source** 选择为 **GitHub Actions**
4. 等待 Actions 中的 “Deploy to GitHub Pages” 工作流完成，站点地址为：

   ```text
   https://<你的用户名>.github.io/<仓库名>/
   ```

> `vite.config.js` 已设置 `base: "./"`，因此无需修改仓库名即可适配项目子路径；如绑定自定义域名，在 Pages 设置中填写即可。
