import { useEffect, useState, useMemo } from 'react';
import type { Book } from './types';
import siteLogo from './assets/logo.png';

type BookKey = keyof Book;

/** 书目数据以独立 JSON 文件异步加载：改数据只需替换 public/books.json，不必重新打包 JS */
const BOOKS_URL = `${import.meta.env.BASE_URL}books.json`;

const headers: { key: BookKey; label: string }[] = [
  { key: '编号', label: '索书号' },
  { key: '文献名', label: '文献名' },
  { key: '责任者', label: '责任者' },
  { key: '年份', label: '年份' },
  { key: '出版社', label: '出版社' },
  { key: '豆瓣链接', label: '豆瓣' },
  { key: '在库状态', label: '在库状态' },
  { key: 'ISBN/ISSN编号', label: 'ISBN/ISSN编号' },
  { key: '核验状态', label: '核验状态' },
];

const VERIFY_STATUSES = ['已核验', '候选待确认', '多版本待定', '有出入', '存疑未采信', '未找到'];

/** 核验状态：彩色标签（列表 / 弹窗 / 未选中的快捷按钮） */
const verifyBadgeClass: Record<string, string> = {
  已核验: 'bg-green-50 text-green-700 border-green-300',
  有出入: 'bg-red-50 text-red-700 border-red-300',
  多版本待定: 'bg-amber-50 text-amber-700 border-amber-300',
  候选待确认: 'bg-blue-50 text-blue-700 border-blue-300',
  存疑未采信: 'bg-gray-100 text-gray-600 border-gray-300',
  未找到: 'bg-slate-100 text-slate-600 border-slate-300',
};

/** 核验状态：选中快捷按钮的实色底白字 */
const verifySelectClass: Record<string, string> = {
  已核验: 'bg-green-600 text-white border-green-600',
  有出入: 'bg-red-600 text-white border-red-600',
  多版本待定: 'bg-amber-500 text-white border-amber-500',
  候选待确认: 'bg-blue-600 text-white border-blue-600',
  存疑未采信: 'bg-gray-600 text-white border-gray-600',
  未找到: 'bg-slate-500 text-white border-slate-500',
};

/**
 * 上海图书馆封面接口存在张冠李戴的情况（记录本身绑定了错误的书影），命中后不再外链兜底，直接显示书壳占位卡。
 * 例：编图-215《上海工人三次武装起义研究》被配成了《未来新金属》的封面。
 */
const BROKEN_SH_COVERS = new Set([
  '6e9d34b7-10f8-48f9-803d-9d3a177b0271', // 编图-215 上海工人三次武装起义研究
]);

/** 从馆藏记录链接中提取 instanceId，拼出上海图书馆封面图外链（兜底，馆方多为自动生成的文字封面） */
function getCoverUrl(book: Book): string {
  const link = book.馆藏记录;
  if (!link) return '';
  const match = link.match(/\/Record\/([^/?#]+)/);
  if (!match || BROKEN_SH_COVERS.has(match[1])) return '';
  return `https://vufind.library.sh.cn/Cover/Show?instanceId=${match[1]}`;
}

/** 本地缓存的书影：豆瓣真实书影优先，其次孔夫子旧书网书影（均为构建时抓取压缩，路径相对站点根目录） */
function getLocalCoverUrl(book: Book): string {
  return book.封面 ? `${import.meta.env.BASE_URL}${book.封面}` : '';
}

/** 封面缩略图：本地书影（豆瓣 → 孔夫子）→ 上图外链 → 书壳占位卡，逐级降级 */
function BookCover({ book, className = '' }: { book: Book; className?: string }) {
  const localUrl = getLocalCoverUrl(book);
  const remoteUrl = getCoverUrl(book);
  const sources = [localUrl, remoteUrl].filter(Boolean);
  const [srcIndex, setSrcIndex] = useState(0);

  // 翻页复用组件时重置降级状态
  useEffect(() => {
    setSrcIndex(0);
  }, [localUrl, remoteUrl]);

  const src = sources[srcIndex];

  if (!src) {
    return (
      <div
        className={`${className} cover-blank flex-shrink-0 overflow-hidden rounded-md flex items-center justify-center transition-transform duration-300`}
        title="暂无封面"
      >
        <span className="font-serif text-[10px] leading-[1.25] text-[#7b6547] font-medium text-center px-1 line-clamp-3">
          {book.文献名 ? book.文献名.slice(0, 8) : '暂无封面'}
        </span>
      </div>
    );
  }

  return (
    <img
      key={src}
      src={src}
      alt={`${book.文献名 || '图书'} 封面`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setSrcIndex(i => i + 1)}
      className={`${className} flex-shrink-0 object-cover rounded-md border border-ink/10 bg-paper-deep shadow-[2px_4px_10px_-4px_rgba(33,26,20,0.5)] transition-transform duration-300`}
    />
  );
}

export default function App() {
  const [searchTerm, setSearchTerm] = useState('');
  const [searchField, setSearchField] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(15);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [verifyFilter, setVerifyFilter] = useState<string>('');
  const [sortField, setSortField] = useState<BookKey | ''>('');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);

  // 异步加载书目数据
  const [data, setData] = useState<Book[] | null>(null);
  const [loadError, setLoadError] = useState<string>('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadError('');
    fetch(BOOKS_URL, { cache: 'no-cache' })
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((list: unknown) => {
        if (cancelled) return;
        if (!Array.isArray(list)) throw new Error('数据格式不正确');
        setData(list as Book[]);
      })
      .catch(err => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // 弹窗打开时：支持 Esc 关闭并锁定背景滚动
  useEffect(() => {
    if (!selectedBook) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedBook(null);
    };
    const prevOverflow = document.body.style.overflow;
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [selectedBook]);

  // 搜索过滤 + 状态/核验筛选 + 排序
  const filteredData = useMemo(() => {
    let result = data ?? [];

    if (statusFilter) {
      result = result.filter(book => book.在库状态 === statusFilter);
    }

    if (verifyFilter) {
      result = result.filter(book => book.核验状态 === verifyFilter);
    }

    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase().trim();
      result = result.filter(book => {
        if (searchField === 'all') {
          return Object.values(book).some(value =>
            String(value ?? '').toLowerCase().includes(term)
          );
        }
        return String(book[searchField as BookKey] ?? '').toLowerCase().includes(term);
      });
    }

    if (sortField) {
      result = [...result].sort((a, b) => {
        const aVal = a[sortField];
        const bVal = b[sortField];
        const aEmpty = aVal === null || aVal === undefined || aVal === '';
        const bEmpty = bVal === null || bVal === undefined || bVal === '';
        // 空值始终排在末尾
        if (aEmpty && bEmpty) return 0;
        if (aEmpty) return 1;
        if (bEmpty) return -1;

        if (typeof aVal === 'number' && typeof bVal === 'number') {
          return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
        }
        const aStr = String(aVal);
        const bStr = String(bVal);
        return sortDirection === 'asc'
          ? aStr.localeCompare(bStr, 'zh-CN')
          : bStr.localeCompare(aStr, 'zh-CN');
      });
    }

    return result;
  }, [data, searchTerm, searchField, statusFilter, verifyFilter, sortField, sortDirection]);

  // 分页
  const totalPages = Math.ceil(filteredData.length / itemsPerPage);
  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredData.slice(start, start + itemsPerPage);
  }, [filteredData, currentPage, itemsPerPage]);

  // 统计信息
  const stats = useMemo(() => {
    const list = data ?? [];
    const inStock = list.filter(b => b.在库状态 === '在库').length;
    const borrowed = list.filter(b => b.在库状态 === '借出').length;
    const verified = list.filter(b => b.核验状态 === '已核验').length;
    return { total: list.length, inStock, borrowed, verified };
  }, [data]);

  const handleSort = (field: BookKey) => {
    if (sortField === field) {
      setSortDirection(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const handleReset = () => {
    setSearchTerm('');
    setSearchField('all');
    setCurrentPage(1);
    setStatusFilter('');
    setVerifyFilter('');
    setSortField('');
    setSortDirection('asc');
  };

  // 高亮匹配文本
  const highlightText = (text: string | number | null | undefined, term: string) => {
    const str = String(text ?? '');
    const trimmed = term.trim();
    if (!trimmed) return str;
    const regex = new RegExp(`(${trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    const parts = str.split(regex);
    const lower = trimmed.toLowerCase();
    return parts.map((part, i) =>
      part.toLowerCase() === lower ? <mark key={i}>{part}</mark> : part
    );
  };

  const SortIcon = ({ field }: { field: BookKey }) => {
    if (sortField !== field) {
      return (
        <svg className="w-3 h-3 text-line ml-1 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
        </svg>
      );
    }
    return sortDirection === 'asc' ? (
      <svg className="w-3 h-3 text-blue-600 ml-1 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 15l7-7 7 7" />
      </svg>
    ) : (
      <svg className="w-3 h-3 text-blue-600 ml-1 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M19 9l-7 7-7-7" />
      </svg>
    );
  };

  // 「已核验」是绝大多数书目的常态，不在前端展示徽标；只展示需要关注的异常核验状态
  const VerifyBadge = ({ status }: { status: string }) =>
    !status || status === '已核验' ? null : (
      <span
        className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full border whitespace-nowrap ${
          verifyBadgeClass[status] ?? 'bg-gray-50 text-gray-600 border-gray-300'
        }`}
      >
        {status}
      </span>
    );

  const StockBadge = ({ status }: { status: Book['在库状态'] }) =>
    status === '在库' ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-green-50 text-green-700 rounded-full border border-green-300 whitespace-nowrap">
        <span className="w-1.5 h-1.5 bg-green-500 rounded-full" />
        在库
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-orange-50 text-orange-700 rounded-full border border-orange-300 whitespace-nowrap">
        <span className="w-1.5 h-1.5 bg-orange-500 rounded-full animate-pulse" />
        借出
      </span>
    );

  const pageNumbers = () => {
    const count = Math.min(5, totalPages);
    return Array.from({ length: count }, (_, i) => {
      if (totalPages <= 5) return i + 1;
      if (currentPage <= 3) return i + 1;
      if (currentPage >= totalPages - 2) return totalPages - 4 + i;
      return currentPage - 2 + i;
    });
  };

  const hasActiveFilter = Boolean(searchTerm || statusFilter || verifyFilter || sortField);

  const ledger: { no: string; label: string; value: number; color: string }[] = [
    { no: '壹', label: '馆藏总量', value: stats.total, color: 'text-sky-300' },
    { no: '贰', label: '在库', value: stats.inStock, color: 'text-green-300' },
    { no: '叁', label: '已借出', value: stats.borrowed, color: 'text-orange-300' },
    { no: '肆', label: '出版信息已核验', value: stats.verified, color: 'text-purple-300' },
  ];

  return (
    <div className="min-h-screen surface-paper text-ink">
      {/* ===================== 刊头 ===================== */}
      <header className="relative overflow-hidden surface-ink text-paper">
        <div className="relative max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 pt-6 sm:pt-7 lg:pt-9">
          <div className="flex items-start justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 sm:gap-5 min-w-0">
              <img
                src={siteLogo}
                alt="上海档案"
                className="h-11 sm:h-14 lg:h-16 w-auto flex-shrink-0 select-none drop-shadow-[0_2px_10px_rgba(0,0,0,0.35)]"
                draggable={false}
              />
              <div className="min-w-0">
                <p className="text-[10px] sm:text-[11px] tracking-[0.26em] sm:tracking-[0.34em] text-gold-light/85 font-medium">
                  上海档案 · 编研部
                </p>
                <h1 className="font-serif text-[19px] min-[360px]:text-[21px] sm:text-3xl lg:text-[38px] font-bold tracking-[0.04em] sm:tracking-[0.08em] text-paper leading-tight mt-1 sm:mt-1.5 whitespace-nowrap">
                  编研部藏书检索系统
                </h1>
                <p className="text-[11px] sm:text-xs text-paper/45 tracking-[0.1em] sm:tracking-[0.14em] mt-1.5 sm:mt-2">
                  {data
                    ? `馆藏书目数据库 · 共收录 ${stats.total} 条记录`
                    : '馆藏书目数据库 · 正在加载书目数据…'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 flex-shrink-0 pt-0.5 sm:pt-1">
              {/* 朱砂方印 */}
              <div
                aria-hidden="true"
                className="hidden sm:flex flex-col items-center justify-center w-11 h-11 bg-cinnabar p-[3px] rounded-md -rotate-3 shadow-[0_3px_10px_rgba(0,0,0,0.35)] select-none"
              >
                <div className="w-full h-full border border-paper-light/50 flex items-center justify-center">
                  <span className="font-serif text-[12px] font-bold leading-[1.05] tracking-[0.06em] text-paper-light text-center">
                    编研
                    <br />
                    藏书
                  </span>
                </div>
              </div>

              <button
                onClick={handleReset}
                aria-label="重置检索条件"
                className="w-9 h-9 sm:w-auto sm:h-auto sm:px-4 sm:py-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm tracking-[0.16em] text-amber-200 bg-amber-400/10 hover:bg-amber-400/20 hover:text-amber-100 border border-amber-300/50 hover:border-amber-300 rounded-full transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                <span className="hidden sm:inline">重置</span>
              </button>
            </div>
          </div>

          {/* 馆藏账册式统计 */}
          <div className="mt-7 lg:mt-8 grid grid-cols-2 lg:grid-cols-4 border-t border-paper/15">
            {ledger.map((item, i) => (
              <div
                key={item.label}
                className={[
                  'py-5 lg:py-6',
                  i % 2 === 0 ? 'pr-4' : 'pl-5 sm:pl-8 border-l border-paper/12',
                  'lg:border-l lg:border-paper/12 lg:pl-8 lg:pr-0',
                  i === 0 ? 'lg:border-l-0 lg:pl-0' : '',
                  i >= 2 ? 'border-t border-paper/10 lg:border-t-0' : '',
                ].join(' ')}
              >
                <div className="flex items-center gap-2">
                  <span className={`font-serif text-[11px] font-semibold ${item.color}`}>{item.no}</span>
                  <span className="text-[11px] tracking-[0.28em] text-paper/50">{item.label}</span>
                </div>
                <p className={`mt-2.5 flex items-baseline gap-1.5 ${item.color}`}>
                  <span className="font-serif text-[36px] lg:text-[44px] leading-none font-semibold tracking-tight tabular-nums">
                    {data ? item.value : '—'}
                  </span>
                  <span className="text-[11px] tracking-[0.16em] opacity-55">条</span>
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* 刊头底线：朱砂 → 赭金 */}
        <div className="h-[3px] w-full bg-gradient-to-r from-cinnabar via-gold to-transparent" />
      </header>

      <main className="relative max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-12 py-7 lg:py-10">
        {loadError ? (
          <div className="fade-rise bg-paper-light border border-cinnabar/25 rounded-2xl shadow-card p-8 sm:p-14 text-center">
            <div className="mx-auto w-14 h-14 border border-cinnabar/45 text-cinnabar font-serif text-2xl flex items-center justify-center rotate-[-4deg] rounded-2xl">
              ！
            </div>
            <p className="font-serif text-xl text-ink tracking-[0.14em] mt-5">书目数据加载失败</p>
            <p className="text-sm text-ink-muted mt-2 break-all">{loadError}</p>
            <button
              onClick={() => setReloadKey(k => k + 1)}
              className="mt-6 px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-white text-sm tracking-[0.18em] rounded-full transition-colors"
            >
              重新加载
            </button>
          </div>
        ) : !data ? (
          <div className="fade-rise bg-paper-light border border-line rounded-2xl shadow-card py-24 px-6 text-center">
            <div className="mx-auto w-8 h-8 rounded-full border-2 border-blue-200 border-t-blue-600 animate-spin" />
            <p className="font-serif text-base tracking-[0.2em] text-ink-soft mt-5">正在翻阅馆藏目录…</p>
            <p className="text-xs text-ink-muted mt-2 tracking-wide">书目数据加载中，请稍候</p>
          </div>
        ) : (
          <>
            {/* 目录导航行 */}
            <div className="fade-rise flex items-center justify-between gap-4 mb-4 px-0.5">
              <div className="flex items-center gap-2.5 text-[11px] tracking-[0.24em] text-ink-muted">
                <span>馆藏总目</span>
                <span className="text-gold text-[8px]">◆</span>
                <span className="text-cinnabar">目录检索</span>
              </div>
              {totalPages > 0 && (
                <span className="font-serif text-xs text-ink-muted tracking-[0.16em] tabular-nums">
                  第 {currentPage} / {totalPages} 页
                </span>
              )}
            </div>

            {/* ===================== 检索台 ===================== */}
            <section
              className="fade-rise relative bg-paper-light border border-line rounded-2xl shadow-card"
              style={{ animationDelay: '0.06s' }}
            >
              <div className="absolute top-0 left-6 h-[3px] w-24 rounded-b-full bg-cinnabar" />
              <div className="p-5 sm:p-7">
                <div className="flex items-end justify-between gap-4 mb-5">
                  <div>
                    <h2 className="font-serif text-lg font-semibold tracking-[0.22em] text-ink">检 索 台</h2>
                    <p className="text-xs text-ink-muted mt-1.5 tracking-wide">
                      按索书号、文献名、责任者、出版社、ISBN/ISSN 检索馆藏
                    </p>
                  </div>
                  <p className="text-xs text-ink-muted whitespace-nowrap pb-0.5">
                    命中
                    <span className="font-serif text-xl text-cinnabar font-semibold tabular-nums mx-1.5">
                      {filteredData.length}
                    </span>
                    条
                  </p>
                </div>

                <div className="flex flex-col lg:flex-row gap-3">
                  <div className="flex-1 relative group">
                    <span className="absolute inset-y-0 left-4 flex items-center pointer-events-none text-ink-muted group-focus-within:text-blue-600 transition-colors">
                      <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                      </svg>
                    </span>
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={e => {
                        setSearchTerm(e.target.value);
                        setCurrentPage(1);
                      }}
                      placeholder="输入关键词搜索：文献名、责任者、出版社、索书号、ISBN..."
                      className="w-full h-12 pl-11 pr-10 bg-paper/50 border border-line rounded-full text-[15px] text-ink placeholder:text-ink-muted/65 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/25 outline-none transition-all"
                    />
                    {searchTerm && (
                      <button
                        onClick={() => {
                          setSearchTerm('');
                          setCurrentPage(1);
                        }}
                        className="absolute inset-y-0 right-3 flex items-center text-ink-muted hover:text-blue-600 transition-colors"
                        aria-label="清空搜索"
                      >
                        <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 lg:contents">
                    <div className="relative">
                      <select
                        value={searchField}
                        onChange={e => {
                          setSearchField(e.target.value);
                          setCurrentPage(1);
                        }}
                        className="appearance-none w-full lg:w-auto lg:min-w-[122px] h-12 pl-3.5 pr-9 bg-paper/50 border border-line rounded-xl text-sm text-ink-soft focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/25 outline-none transition-all cursor-pointer"
                        aria-label="搜索字段"
                      >
                        <option value="all">全部字段</option>
                        {headers.map(h => (
                          <option key={h.key} value={h.key}>
                            {h.label}
                          </option>
                        ))}
                      </select>
                      <svg className="w-3.5 h-3.5 text-ink-muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>

                    <div className="relative">
                      <select
                        value={statusFilter}
                        onChange={e => {
                          setStatusFilter(e.target.value);
                          setCurrentPage(1);
                        }}
                        className="appearance-none w-full lg:w-auto lg:min-w-[114px] h-12 pl-3.5 pr-9 bg-paper/50 border border-line rounded-xl text-sm text-ink-soft focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/25 outline-none transition-all cursor-pointer"
                        aria-label="在库状态"
                      >
                        <option value="">全部状态</option>
                        <option value="在库">在库</option>
                        <option value="借出">借出</option>
                      </select>
                      <svg className="w-3.5 h-3.5 text-ink-muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>

                    <div className="relative col-span-2 lg:col-span-1">
                      <select
                        value={verifyFilter}
                        onChange={e => {
                          setVerifyFilter(e.target.value);
                          setCurrentPage(1);
                        }}
                        className="appearance-none w-full lg:w-auto lg:min-w-[138px] h-12 pl-3.5 pr-9 bg-paper/50 border border-line rounded-xl text-sm text-ink-soft focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/25 outline-none transition-all cursor-pointer"
                        aria-label="核验状态"
                      >
                        <option value="">全部核验状态</option>
                        {VERIFY_STATUSES.map(s => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <svg className="w-3.5 h-3.5 text-ink-muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </div>
                </div>

                {/* 快捷筛选：彩色胶囊按钮，状态一眼可辨 */}
                <div className="mt-5 pt-4 border-t border-dashed border-line flex flex-wrap items-center gap-x-2 gap-y-2.5">
                  <span className="text-xs text-ink-muted tracking-wide mr-1">快捷：</span>
                  <button
                    onClick={() => {
                      setStatusFilter('');
                      setCurrentPage(1);
                    }}
                    className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                      statusFilter === ''
                        ? 'bg-gray-800 text-white border-gray-800'
                        : 'bg-gray-100 text-gray-600 border-gray-300 hover:bg-gray-200'
                    }`}
                  >
                    全部
                  </button>
                  <button
                    onClick={() => {
                      setStatusFilter(statusFilter === '在库' ? '' : '在库');
                      setCurrentPage(1);
                    }}
                    className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                      statusFilter === '在库'
                        ? 'bg-green-600 text-white border-green-600'
                        : 'bg-green-50 text-green-700 border-green-300 hover:bg-green-100'
                    }`}
                  >
                    ✓ 在库
                  </button>
                  <button
                    onClick={() => {
                      setStatusFilter(statusFilter === '借出' ? '' : '借出');
                      setCurrentPage(1);
                    }}
                    className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                      statusFilter === '借出'
                        ? 'bg-orange-600 text-white border-orange-600'
                        : 'bg-orange-50 text-orange-700 border-orange-300 hover:bg-orange-100'
                    }`}
                  >
                    ✗ 借出
                  </button>

                  <span className="w-px h-4 bg-line mx-1.5 hidden sm:inline-block" />

                  {VERIFY_STATUSES.map(s => {
                    const active = verifyFilter === s;
                    return (
                      <button
                        key={s}
                        onClick={() => {
                          setVerifyFilter(active ? '' : s);
                          setCurrentPage(1);
                        }}
                        className={`px-3 py-1 text-xs rounded-full border transition-colors ${
                          active
                            ? `${verifySelectClass[s]} shadow-sm`
                            : `${verifyBadgeClass[s]} hover:brightness-95`
                        }`}
                      >
                        {s}
                      </button>
                    );
                  })}

                  {hasActiveFilter && (
                    <button
                      onClick={handleReset}
                      className="ml-auto text-xs text-blue-600 hover:text-blue-800 underline underline-offset-2 transition-colors"
                    >
                      清除条件
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* ===================== 书目列表 ===================== */}
            <section
              className="fade-rise mt-6 bg-paper-light border border-line rounded-2xl shadow-card overflow-hidden"
              style={{ animationDelay: '0.12s' }}
            >
              {filteredData.length === 0 ? (
                <div className="py-20 px-6 text-center">
                  <div className="mx-auto w-14 h-14 border border-cinnabar/45 text-cinnabar font-serif text-2xl flex items-center justify-center rotate-[-4deg] rounded-2xl">
                    空
                  </div>
                  <p className="mt-5 font-serif text-xl text-ink tracking-[0.14em]">未检得相符书目</p>
                  <p className="mt-2 text-sm text-ink-muted tracking-wide">请调整关键词或筛选条件后再试</p>
                  <button
                    onClick={handleReset}
                    className="mt-6 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm tracking-[0.18em] rounded-full transition-colors"
                  >
                    重置检索条件
                  </button>
                </div>
              ) : (
                <>
                  {/* 桌面端目录表 */}
                  <div className="overflow-x-auto hidden lg:block">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="border-b-2 border-ink/85">
                          {headers.map(h => (
                            <th
                              key={h.key}
                              className="px-4 py-3.5 text-left text-[11px] font-medium tracking-[0.16em] text-ink-soft whitespace-nowrap cursor-pointer hover:text-blue-600 transition-colors select-none"
                              onClick={() => handleSort(h.key)}
                            >
                              {h.label} <SortIcon field={h.key} />
                            </th>
                          ))}
                          <th className="px-4 py-3.5 text-left text-[11px] font-medium tracking-[0.16em] text-ink-muted whitespace-nowrap w-24">
                            详情
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedData.map(row => (
                          <tr
                            key={row.id}
                            className="group border-b border-line/70 last:border-0 hover:bg-blue-50/60 transition-colors"
                          >
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className="inline-block rounded-lg border border-amber-300 bg-amber-100 px-2 py-0.5 font-mono text-[12.5px] font-bold text-amber-900 tracking-wide shadow-sm">
                                {highlightText(row.编号, searchTerm)}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 max-w-[330px]">
                              <div className="flex items-center gap-3">
                                <BookCover book={row} className="w-9 h-12 group-hover:-translate-y-0.5" />
                                <div className="min-w-0">
                                  <span
                                    className="block font-serif text-[15px] font-semibold text-ink leading-snug line-clamp-2"
                                    title={row.文献名}
                                  >
                                    {row.文献名 ? (
                                      highlightText(row.文献名, searchTerm)
                                    ) : (
                                      <span className="text-ink-muted/60 font-normal">（题名未著录）</span>
                                    )}
                                  </span>
                                  {row.原题名 && (
                                    <p className="text-[11px] text-ink-muted mt-0.5 truncate" title={row.原题名}>
                                      原题名：{row.原题名}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3 text-[13px] text-ink-soft max-w-[170px]">
                              <span className="block truncate" title={row.责任者}>
                                {row.责任者 ? (
                                  highlightText(row.责任者, searchTerm)
                                ) : (
                                  <span className="text-ink-muted/50">—</span>
                                )}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-serif text-sm text-ink-soft whitespace-nowrap tabular-nums">
                              {row.年份 ?? <span className="text-ink-muted/50">—</span>}
                            </td>
                            <td className="px-4 py-3 text-[13px] text-ink-soft max-w-[160px]">
                              <span className="block truncate" title={row.出版社}>
                                {row.出版社 ? (
                                  highlightText(row.出版社, searchTerm)
                                ) : (
                                  <span className="text-ink-muted/50">—</span>
                                )}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {row.豆瓣链接 ? (
                                <a
                                  href={row.豆瓣链接}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs text-blue-600 hover:text-blue-800 hover:underline transition-colors"
                                  onClick={e => e.stopPropagation()}
                                >
                                  豆瓣 ↗
                                </a>
                              ) : (
                                <span className="text-ink-muted/50 text-sm">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <StockBadge status={row.在库状态} />
                            </td>
                            <td className="px-4 py-3 font-mono text-[12px] text-ink-muted whitespace-nowrap">
                              {row['ISBN/ISSN编号'] ? (
                                highlightText(row['ISBN/ISSN编号'], searchTerm)
                              ) : (
                                <span className="text-ink-muted/50">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              {row.核验状态 === '已核验' ? (
                                <span className="text-ink-muted/40">—</span>
                              ) : (
                                <span title={row.核验说明}>
                                  <VerifyBadge status={row.核验状态} />
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <button
                                onClick={() => setSelectedBook(row)}
                                className="inline-flex items-center gap-1.5 text-xs tracking-[0.12em] text-blue-600 hover:text-blue-800 transition-colors whitespace-nowrap"
                              >
                                详情
                                <span className="inline-block transition-transform group-hover:translate-x-0.5">→</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* 移动端卡片 */}
                  <div className="lg:hidden divide-y divide-line/70">
                    {paginatedData.map(row => (
                      <div
                        key={row.id}
                        className="p-4 sm:p-5 active:bg-blue-50/60 transition-colors cursor-pointer"
                        onClick={() => setSelectedBook(row)}
                      >
                        <div className="flex items-start gap-3.5">
                          <BookCover book={row} className="w-14 h-[76px]" />
                          <div className="flex-1 min-w-0 flex justify-between items-start gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 mb-1.5">
                                <span className="inline-flex items-center rounded-lg border border-amber-300 bg-amber-100 px-2 py-0.5 font-mono text-xs font-bold text-amber-900 tracking-wide shadow-sm">
                                  {highlightText(row.编号, searchTerm)}
                                </span>
                                <StockBadge status={row.在库状态} />
                                <VerifyBadge status={row.核验状态} />
                              </div>
                              <h3 className="font-serif font-semibold text-ink text-[15px] leading-snug">
                                {row.文献名 ? (
                                  highlightText(row.文献名, searchTerm)
                                ) : (
                                  <span className="text-ink-muted/60 font-normal">（题名未著录）</span>
                                )}
                              </h3>
                              <p className="text-xs text-ink-muted mt-1.5 tracking-wide">
                                {[row.责任者, row.出版社, row.年份 ? `${row.年份}年` : '']
                                  .filter(Boolean)
                                  .join(' · ') || '出版信息未著录'}
                              </p>
                              {row['ISBN/ISSN编号'] && (
                                <p className="text-[11px] text-ink-muted/80 mt-1 font-mono">
                                  ISBN {row['ISBN/ISSN编号']}
                                </p>
                              )}
                              {row.原题名 && (
                                <p className="text-[11px] text-ink-muted mt-1 tracking-wide">
                                  原题名：{row.原题名}
                                </p>
                              )}
                            </div>
                            {row.豆瓣链接 && (
                              <a
                                href={row.豆瓣链接}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-blue-600 hover:text-blue-800 hover:underline flex-shrink-0 transition-colors"
                                onClick={e => e.stopPropagation()}
                              >
                                豆瓣 ↗
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* 分页 */}
                  {totalPages > 1 && (
                    <div className="px-4 sm:px-6 py-4 border-t border-line flex flex-col sm:flex-row items-center justify-between gap-3 bg-paper/40">
                      <p className="text-xs text-ink-muted tracking-wide">
                        第{' '}
                        <span className="font-serif text-sm text-ink font-semibold tabular-nums">
                          {(currentPage - 1) * itemsPerPage + 1}
                        </span>
                        –
                        <span className="font-serif text-sm text-ink font-semibold tabular-nums">
                          {Math.min(currentPage * itemsPerPage, filteredData.length)}
                        </span>{' '}
                        条 · 共{' '}
                        <span className="font-serif text-sm text-ink font-semibold tabular-nums">
                          {filteredData.length}
                        </span>{' '}
                        条
                      </p>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => setCurrentPage(1)}
                          disabled={currentPage === 1}
                          className="w-8 h-8 flex items-center justify-center text-sm rounded-full text-ink-soft hover:bg-blue-50 hover:text-blue-600 disabled:text-ink-muted/40 disabled:hover:bg-transparent disabled:hover:text-ink-muted/40 disabled:cursor-not-allowed transition-colors"
                          aria-label="第一页"
                        >
                          «
                        </button>
                        <button
                          onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                          disabled={currentPage === 1}
                          className="w-8 h-8 flex items-center justify-center text-base rounded-full text-ink-soft hover:bg-blue-50 hover:text-blue-600 disabled:text-ink-muted/40 disabled:hover:bg-transparent disabled:hover:text-ink-muted/40 disabled:cursor-not-allowed transition-colors"
                          aria-label="上一页"
                        >
                          ‹
                        </button>
                        {pageNumbers().map(page => (
                          <button
                            key={page}
                            onClick={() => setCurrentPage(page)}
                            className={`w-8 h-8 text-sm font-serif rounded-full transition-colors tabular-nums ${
                              currentPage === page
                                ? 'bg-blue-600 text-white font-semibold shadow-sm'
                                : 'text-blue-600 hover:bg-blue-50'
                            }`}
                          >
                            {page}
                          </button>
                        ))}
                        <button
                          onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                          disabled={currentPage === totalPages}
                          className="w-8 h-8 flex items-center justify-center text-base rounded-full text-ink-soft hover:bg-blue-50 hover:text-blue-600 disabled:text-ink-muted/40 disabled:hover:bg-transparent disabled:hover:text-ink-muted/40 disabled:cursor-not-allowed transition-colors"
                          aria-label="下一页"
                        >
                          ›
                        </button>
                        <button
                          onClick={() => setCurrentPage(totalPages)}
                          disabled={currentPage === totalPages}
                          className="w-8 h-8 flex items-center justify-center text-sm rounded-full text-ink-soft hover:bg-blue-50 hover:text-blue-600 disabled:text-ink-muted/40 disabled:hover:bg-transparent disabled:hover:text-ink-muted/40 disabled:cursor-not-allowed transition-colors"
                          aria-label="最后一页"
                        >
                          »
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* 页脚 */}
            <footer className="fade-rise mt-14 pb-10 text-center" style={{ animationDelay: '0.18s' }}>
              <div className="flex items-center justify-center gap-3">
                <span className="h-px w-16 bg-line" />
                <span className="w-1.5 h-1.5 bg-gold rotate-45" />
                <span className="h-px w-16 bg-line" />
              </div>
              <p className="mt-4 text-xs text-ink-muted tracking-[0.08em]">
                书目数据由 books.json 异步加载 · 支持索书号、文献名、责任者、出版社、ISBN/ISSN 等多字段检索
              </p>
              <p className="mt-1.5 text-[11px] text-ink-muted/70 tracking-[0.18em]">上海档案 · 编研部藏书目录</p>
            </footer>
          </>
        )}
      </main>

      {/* ===================== 馆藏目录卡（详情弹窗） ===================== */}
      {selectedBook && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-ink/55 backdrop-blur-sm"
          style={{ animation: 'veil-in 0.2s ease' }}
          onClick={() => setSelectedBook(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="馆藏书目详情"
            className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-paper-light border border-ink/15 rounded-2xl shadow-[0_32px_80px_-24px_rgba(15,11,8,0.7)]"
            style={{ animation: 'card-in 0.28s cubic-bezier(0.22, 0.7, 0.3, 1)' }}
            onClick={e => e.stopPropagation()}
          >
            {/* 顶部朱砂线 */}
            <div className="h-1 w-full bg-gradient-to-r from-cinnabar via-cinnabar/80 to-gold/70" />

            {/* 卡片头部 */}
            <div className="px-6 sm:px-8 pt-5 pb-5 border-b-2 border-double border-line">
              <div className="flex items-center justify-between gap-4">
                <p className="text-[11px] tracking-[0.28em] text-cinnabar">馆藏目录卡 · CATALOG CARD</p>
                <button
                  onClick={() => setSelectedBook(null)}
                  className="w-8 h-8 -mr-1.5 flex items-center justify-center rounded-full text-ink-muted hover:text-blue-600 hover:bg-blue-50 transition-colors flex-shrink-0"
                  aria-label="关闭"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <div className="mt-4 flex items-start gap-5">
                <BookCover book={selectedBook} className="w-20 h-[108px] sm:w-[92px] sm:h-[124px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs">
                    <span className="text-[11px] tracking-[0.2em] text-ink-muted">索书号</span>
                    <span className="inline-flex items-center rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-0.5 font-mono text-[13px] font-bold text-amber-900 tracking-wide shadow-sm">
                      {selectedBook.编号}
                    </span>
                    <StockBadge status={selectedBook.在库状态} />
                    <VerifyBadge status={selectedBook.核验状态} />
                  </div>
                  <h2 className="font-serif text-xl sm:text-2xl font-bold text-ink tracking-wide leading-snug mt-2.5 break-words">
                    {selectedBook.文献名 || '（题名未著录）'}
                  </h2>
                  <p className="font-serif text-sm text-ink-soft mt-1.5">
                    {selectedBook.责任者 || '责任者未著录'}
                  </p>
                </div>
              </div>
            </div>

            {/* 卡片内容 */}
            <div className="px-6 sm:px-8 py-5">
              <dl className="divide-y divide-dotted divide-line">
                <div className="grid grid-cols-[84px_1fr] gap-4 py-2.5 items-baseline">
                  <dt className="text-[11px] tracking-[0.2em] text-ink-muted">出版社</dt>
                  <dd className="text-sm text-ink-soft">{selectedBook.出版社 || '—'}</dd>
                </div>
                <div className="grid grid-cols-[84px_1fr] gap-4 py-2.5 items-baseline">
                  <dt className="text-[11px] tracking-[0.2em] text-ink-muted">出版年份</dt>
                  <dd className="font-serif text-sm text-ink-soft tabular-nums">
                    {selectedBook.年份 ? `${selectedBook.年份} 年` : '—'}
                  </dd>
                </div>
                {selectedBook.原题名 && (
                  <div className="grid grid-cols-[84px_1fr] gap-4 py-2.5 items-baseline">
                    <dt className="text-[11px] tracking-[0.2em] text-ink-muted">原题名</dt>
                    <dd className="font-serif text-sm text-ink-soft break-words leading-relaxed">
                      {selectedBook.原题名}
                    </dd>
                  </div>
                )}
                <div className="grid grid-cols-[84px_1fr] gap-4 py-2.5 items-baseline">
                  <dt className="text-[11px] tracking-[0.2em] text-ink-muted">豆瓣条目</dt>
                  <dd className="text-sm min-w-0">
                    {selectedBook.豆瓣链接 ? (
                      <a
                        href={selectedBook.豆瓣链接}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-xs text-blue-600 hover:text-blue-800 underline underline-offset-2 decoration-blue-400 break-all"
                      >
                        {selectedBook.豆瓣链接}
                      </a>
                    ) : (
                      <span className="text-ink-muted/70">暂无链接</span>
                    )}
                  </dd>
                </div>
                <div className="grid grid-cols-[84px_1fr] gap-4 py-2.5 items-baseline">
                  <dt className="text-[11px] tracking-[0.2em] text-ink-muted">ISBN/ISSN</dt>
                  <dd className="font-mono text-sm text-ink-soft break-all">
                    {selectedBook['ISBN/ISSN编号'] || '—'}
                  </dd>
                </div>
                <div className="grid grid-cols-[84px_1fr] gap-4 py-2.5 items-baseline">
                  <dt className="text-[11px] tracking-[0.2em] text-ink-muted">在库状态</dt>
                  <dd className="text-sm">
                    <StockBadge status={selectedBook.在库状态} />
                  </dd>
                </div>
              </dl>

              {selectedBook.借用人 && (
                <div className="mt-3 flex items-center gap-3 p-3 bg-orange-50 border border-orange-200 rounded-xl">
                  <span className="text-[11px] tracking-[0.2em] text-orange-600 w-[60px] flex-shrink-0">借用人</span>
                  <span className="text-sm text-orange-700 font-medium">{selectedBook.借用人}</span>
                </div>
              )}

              {/* 核验信息 */}
              <div className="mt-6">
                <h3 className="flex items-center gap-2 text-[11px] tracking-[0.24em] text-ink-muted mb-3">
                  <span className="inline-block w-1.5 h-1.5 bg-cinnabar rotate-45" />
                  出版信息核验
                </h3>
                <div className="space-y-3">
                  {selectedBook.核验来源 && (
                    <div className="border-l-2 border-blue-400 pl-3.5">
                      <p className="text-[11px] tracking-[0.18em] text-blue-600 mb-1">核验来源</p>
                      <p className="text-sm text-ink-soft break-words leading-relaxed">{selectedBook.核验来源}</p>
                    </div>
                  )}
                  {selectedBook.核验说明 && (
                    <div className="border-l-2 border-blue-400 pl-3.5">
                      <p className="text-[11px] tracking-[0.18em] text-blue-600 mb-1">核验说明</p>
                      <p className="text-sm text-ink-soft whitespace-pre-wrap break-words leading-relaxed">
                        {selectedBook.核验说明}
                      </p>
                    </div>
                  )}
                  {selectedBook.候选记录 && (
                    <div className="border-l-2 border-orange-400 bg-orange-50/70 pl-3.5 pr-3 py-2">
                      <p className="text-[11px] tracking-[0.18em] text-orange-600 mb-1">候选记录（未采信）</p>
                      <p className="text-sm text-ink-soft whitespace-pre-wrap break-words leading-relaxed">
                        {selectedBook.候选记录}
                      </p>
                    </div>
                  )}
                  {(selectedBook.馆藏记录 || selectedBook.国图记录) && (
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                      {selectedBook.馆藏记录 && (
                        <a
                          href={selectedBook.馆藏记录}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-800 border-b border-blue-300 hover:border-blue-600 pb-0.5 transition-colors"
                        >
                          查看上海图书馆馆藏记录
                          <span aria-hidden="true">↗</span>
                        </a>
                      )}
                      {selectedBook.国图记录 && (
                        <a
                          href={selectedBook.国图记录}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-800 border-b border-blue-300 hover:border-blue-600 pb-0.5 transition-colors"
                        >
                          查看国家图书馆记录
                          <span aria-hidden="true">↗</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* 目录卡穿孔装饰 */}
              <div className="flex justify-center pt-6 pb-0.5" aria-hidden="true">
                <span className="w-3.5 h-3.5 rounded-full border border-line bg-paper shadow-[inset_0_1px_2px_rgba(33,26,20,0.25)]" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
