/** 单条书目，字段与 scripts/build_books.py 生成的 public/books.json 一一对应 */
export interface Book {
  /** 内部唯一键（用于列表 key，原表“编号”存在重复） */
  id: number;
  /** 原表序号，空值时为 null */
  序号: number | null;
  编号: string;
  文献名: string;
  责任者: string;
  年份: number | null;
  出版社: string;
  /** 豆瓣条目链接（原表“豆瓣信息”列实为 URL；G 列缺失时回退到 P 列链接） */
  豆瓣链接: string;
  在库状态: '在库' | '借出';
  借用人: string;
  'ISBN/ISSN编号': string;
  /** 出版信息核验状态：已核验 / 有出入 / 多版本待定 / 候选待确认 / 存疑未采信 / 未找到 */
  核验状态: string;
  核验来源: string;
  核验说明: string;
  /** 未采信的候选馆藏记录（多条以换行分隔） */
  候选记录: string;
  /** 上海图书馆馆藏记录链接（O 列超链接） */
  馆藏记录: string;
  /** 原题名（原书/原表繁体或旧题名著录，无则为空） */
  原题名: string;
  /** 国家图书馆记录链接（R 列超链接） */
  国图记录: string;
  /** 本地豆瓣真实书影缩略图（相对 public 的路径，如 covers/25884038.webp；无则为空） */
  封面: string;
}
