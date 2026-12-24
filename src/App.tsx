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

const verifyBadgeClass: Record<string, string> = {
  已核验: 'bg-green-50 text-green-700 border-green-200',
  有出入: 'bg-red-50 text-red-700 border-red-200',
  多版本待定: 'bg-amber-50 text-amber-700 border-amber-200',
  候选待确认: 'bg-blue-50 text-blue-700 border-blue-200',
  存疑未采信: 'bg-gray-100 text-gray-600 border-gray-200',
  未找到: 'bg-slate-50 text-slate-500 border-slate-200',
};

const verifySelectClass: Record<string, string> = {
  已核验: 'bg-green-600 text-white',
  有出入: 'bg-red-600 text-white',
  多版本待定: 'bg-amber-500 text-white',
  候选待确认: 'bg-blue-600 text-white',
  存疑未采信: 'bg-gray-600 text-white',
  未找到: 'bg-slate-500 text-white',
};

/** 从馆藏记录链接中提取 instanceId，拼出上海图书馆封面图外链（仅存 URL，不落地图片） */
function getCoverUrl(book: Book): string {
  const link = book.馆藏记录;
  if (!link) return '';
  const match = link.match(/\/Record\/([^/?#]+)/);
  return match ? `https://vufind.library.sh.cn/Cover/Show?instanceId=${match[1]}` : '';
}

/** 封面缩略图：直接引用外链；无链接或加载失败时显示文字占位卡 */
function BookCover({ book, className = '' }: { book: Book; className?: string }) {
  const [failed, setFailed] = useState(false);
  const url = getCoverUrl(book);

  if (!url || failed) {
    return (
      <div
        className={`${className} flex-shrink-0 rounded-md bg-gradient-to-br from-amber-100 to-amber-200 border border-amber-300/70 flex items-center justify-center overflow-hidden`}
        title="暂无封面"
      >
        <span className="text-[10px] leading-tight text-amber-800 font-medium text-center px-1 line-clamp-3">
          {book.文献名 ? book.文献名.slice(0, 8) : '暂无封面'}
        </span>
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={`${book.文献名 || '图书'} 封面`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} flex-shrink-0 object-cover rounded-md border border-gray-200 bg-gray-50 shadow-sm`}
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
      part.toLowerCase() === lower ? (
        <mark key={i} className="bg-yellow-200 text-yellow-900 rounded px-0.5">{part}</mark>
      ) : (
        part
      )
    );
  };

  const SortIcon = ({ field }: { field: BookKey }) => {
    if (sortField !== field) {
      return (
        <svg className="w-3 h-3 text-gray-300 ml-1 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
        </svg>
      );
    }
    return sortDirection === 'asc' ? (
      <svg className="w-3 h-3 text-blue-500 ml-1 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
      </svg>
    ) : (
      <svg className="w-3 h-3 text-blue-500 ml-1 inline" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
      </svg>
    );
  };

  const VerifyBadge = ({ status }: { status: string }) => (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full border whitespace-nowrap ${
        verifyBadgeClass[status] ?? 'bg-gray-50 text-gray-600 border-gray-200'
      }`}
    >
      {status}
    </span>
  );

  const StockBadge = ({ status }: { status: Book['在库状态'] }) =>
    status === '在库' ? (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-green-50 text-green-700 rounded-full border border-green-200 whitespace-nowrap">
        <span className="w-1.5 h-1.5 bg-green-500 rounded-full"></span>
        在库
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-orange-50 text-orange-700 rounded-full border border-orange-200 whitespace-nowrap">
        <span className="w-1.5 h-1.5 bg-orange-500 rounded-full animate-pulse"></span>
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

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50/30 to-indigo-50/50">
      {/* 头部 */}
      <header className="border-b border-amber-200/70 bg-gradient-to-b from-[#f1e2a1] via-[#eee3c7] to-[#eee3d1] shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={siteLogo}
              alt="上海档案"
              className="h-11 lg:h-12 w-auto flex-shrink-0 select-none"
              draggable={false}
            />
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-[#4a3410] truncate">编研部藏书检索系统</h1>
              <p className="text-xs text-[#7a5c2e] truncate">
                {data ? `馆藏书目数据库 · 共收录 ${stats.total} 条记录` : '馆藏书目数据库 · 正在加载书目数据…'}
              </p>
            </div>
          </div>
          <button
            onClick={handleReset}
            className="text-sm text-[#5b3a12] bg-white/70 hover:bg-white/90 backdrop-blur-sm border border-white/70 shadow-sm px-4 py-2 rounded-lg transition-colors flex items-center gap-1.5 flex-shrink-0"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            重置
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {loadError ? (
          <div className="bg-white rounded-xl border border-red-200 p-8 text-center shadow-sm">
            <p className="text-red-600 font-medium">书目数据加载失败</p>
            <p className="text-sm text-gray-500 mt-1 break-all">{loadError}</p>
            <button
              onClick={() => setReloadKey(k => k + 1)}
              className="mt-4 px-4 py-2 text-sm rounded-lg bg-amber-500 hover:bg-amber-600 text-white transition-colors"
            >
              重新加载
            </button>
          </div>
        ) : !data ? (
          <div className="bg-white rounded-xl border border-gray-200/80 p-10 text-center shadow-sm">
            <div className="inline-block w-8 h-8 border-2 border-amber-300 border-t-amber-600 rounded-full animate-spin" />
            <p className="text-sm text-gray-500 mt-4">正在加载书目数据…</p>
          </div>
        ) : (
          <>
        {/* 统计卡片 */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-xl p-4 border border-gray-200/80 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                </svg>
              </div>
              <div>
                <p className="text-2xl font-bold text-gray-900">{stats.total}</p>
                <p className="text-xs text-gray-500">馆藏总量</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 border border-gray-200/80 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <div>
                <p className="text-2xl font-bold text-green-600">{stats.inStock}</p>
                <p className="text-xs text-gray-500">在库</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 border border-gray-200/80 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-orange-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                </svg>
              </div>
              <div>
                <p className="text-2xl font-bold text-orange-600">{stats.borrowed}</p>
                <p className="text-xs text-gray-500">已借出</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 border border-gray-200/80 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z" />
                </svg>
              </div>
              <div>
                <p className="text-2xl font-bold text-purple-600">{stats.verified}</p>
                <p className="text-xs text-gray-500">出版信息已核验</p>
              </div>
            </div>
          </div>
        </div>

        {/* 搜索和筛选区域 */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200/80 p-5 mb-6">
          <div className="flex flex-col lg:flex-row gap-3">
            <div className="flex-1 relative">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                <svg className="w-5 h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
              </div>
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                placeholder="输入关键词搜索：文献名、责任者、出版社、索书号、ISBN..."
                className="w-full pl-12 pr-10 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 outline-none transition-all text-gray-700 placeholder-gray-400 bg-gray-50/50 focus:bg-white"
              />
              {searchTerm && (
                <button
                  onClick={() => { setSearchTerm(''); setCurrentPage(1); }}
                  className="absolute inset-y-0 right-0 pr-4 flex items-center text-gray-400 hover:text-gray-600"
                  aria-label="清空搜索"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>

            <select
              value={searchField}
              onChange={(e) => { setSearchField(e.target.value); setCurrentPage(1); }}
              className="px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 outline-none text-gray-700 bg-gray-50/50 min-w-[130px]"
              aria-label="搜索字段"
            >
              <option value="all">全部字段</option>
              {headers.map(h => (
                <option key={h.key} value={h.key}>{h.label}</option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setCurrentPage(1); }}
              className="px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 outline-none text-gray-700 bg-gray-50/50 min-w-[120px]"
              aria-label="在库状态"
            >
              <option value="">全部状态</option>
              <option value="在库">在库</option>
              <option value="借出">借出</option>
            </select>

            <select
              value={verifyFilter}
              onChange={(e) => { setVerifyFilter(e.target.value); setCurrentPage(1); }}
              className="px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 outline-none text-gray-700 bg-gray-50/50 min-w-[140px]"
              aria-label="核验状态"
            >
              <option value="">全部核验状态</option>
              {VERIFY_STATUSES.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          {/* 快捷筛选 */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="text-xs text-gray-400">快捷：</span>
            <button
              onClick={() => { setStatusFilter(''); setCurrentPage(1); }}
              className={`px-3 py-1 text-xs rounded-full transition-all ${
                statusFilter === '' ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              全部
            </button>
            <button
              onClick={() => { setStatusFilter(statusFilter === '在库' ? '' : '在库'); setCurrentPage(1); }}
              className={`px-3 py-1 text-xs rounded-full transition-all ${
                statusFilter === '在库' ? 'bg-green-600 text-white' : 'bg-green-50 text-green-700 hover:bg-green-100'
              }`}
            >
              ✓ 在库
            </button>
            <button
              onClick={() => { setStatusFilter(statusFilter === '借出' ? '' : '借出'); setCurrentPage(1); }}
              className={`px-3 py-1 text-xs rounded-full transition-all ${
                statusFilter === '借出' ? 'bg-orange-600 text-white' : 'bg-orange-50 text-orange-700 hover:bg-orange-100'
              }`}
            >
              ✗ 借出
            </button>
            <span className="w-px h-4 bg-gray-200 mx-1 hidden sm:inline-block" />
            {VERIFY_STATUSES.map(s => (
              <button
                key={s}
                onClick={() => { setVerifyFilter(verifyFilter === s ? '' : s); setCurrentPage(1); }}
                className={`px-3 py-1 text-xs rounded-full transition-all ${
                  verifyFilter === s
                    ? verifySelectClass[s]
                    : 'bg-gray-50 text-gray-600 border border-gray-200 hover:bg-gray-100'
                }`}
              >
                {s}
              </button>
            ))}
            <span className="ml-auto text-xs text-gray-400">
              找到 <strong className="text-gray-700">{filteredData.length}</strong> 条结果
            </span>
          </div>
        </div>

        {/* 结果表格 */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200/80 overflow-hidden">
          {filteredData.length === 0 ? (
            <div className="py-20 text-center">
              <div className="w-20 h-20 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
                <svg className="w-10 h-10 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <p className="text-gray-500 text-lg">未找到匹配的书目记录</p>
              <p className="text-gray-400 text-sm mt-1">请尝试调整搜索条件</p>
              <button
                onClick={handleReset}
                className="mt-4 px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors text-sm"
              >
                重置所有筛选
              </button>
            </div>
          ) : (
            <>
              {/* 桌面端表格 */}
              <div className="overflow-x-auto hidden lg:block">
                <table className="w-full">
                  <thead>
                    <tr className="bg-gray-50/80 border-b border-gray-200">
                      {headers.map(h => (
                        <th
                          key={h.key}
                          className="px-4 py-3.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider whitespace-nowrap cursor-pointer hover:text-blue-600 transition-colors select-none"
                          onClick={() => handleSort(h.key)}
                        >
                          {h.label} <SortIcon field={h.key} />
                        </th>
                      ))}
                      <th className="px-4 py-3.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider w-16">详情</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {paginatedData.map(row => (
                      <tr key={row.id} className="hover:bg-blue-50/40 transition-colors group">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-mono text-sm font-bold tracking-wide shadow-sm">
                            {highlightText(row.编号, searchTerm)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-sm font-medium text-gray-900 max-w-[300px]">
                          <div className="flex items-center gap-3">
                            <BookCover book={row} className="w-9 h-12" />
                            <span className="min-w-0 truncate" title={row.文献名}>
                              {row.文献名 ? highlightText(row.文献名, searchTerm) : <span className="text-gray-300">（题名未著录）</span>}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-700 max-w-[180px]">
                          <span className="block truncate" title={row.责任者}>
                            {row.责任者 ? highlightText(row.责任者, searchTerm) : <span className="text-gray-300">—</span>}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">
                          {row.年份 ?? <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-700 max-w-[160px]">
                          <span className="block truncate" title={row.出版社}>
                            {row.出版社 ? highlightText(row.出版社, searchTerm) : <span className="text-gray-300">—</span>}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {row.豆瓣链接 ? (
                            <a
                              href={row.豆瓣链接}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-blue-600 hover:text-blue-800 hover:underline"
                              onClick={e => e.stopPropagation()}
                            >
                              豆瓣 ↗
                            </a>
                          ) : (
                            <span className="text-gray-300 text-sm">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StockBadge status={row.在库状态} />
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-500 font-mono whitespace-nowrap">
                          {row['ISBN/ISSN编号'] ? highlightText(row['ISBN/ISSN编号'], searchTerm) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-4 py-3">
                          <span title={row.核验说明}>
                            <VerifyBadge status={row.核验状态} />
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => setSelectedBook(row)}
                            className="text-blue-500 hover:text-blue-700 text-sm transition-colors whitespace-nowrap"
                          >
                            详情
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* 移动端卡片 */}
              <div className="lg:hidden divide-y divide-gray-100">
                {paginatedData.map(row => (
                  <div
                    key={row.id}
                    className="p-4 hover:bg-blue-50/40 transition-colors cursor-pointer"
                    onClick={() => setSelectedBook(row)}
                  >
                    <div className="flex items-start gap-3">
                      <BookCover book={row} className="w-14 h-[76px]" />
                      <div className="flex-1 min-w-0 flex justify-between items-start gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 font-mono text-sm font-bold tracking-wide">
                              {row.编号}
                            </span>
                            <StockBadge status={row.在库状态} />
                            <VerifyBadge status={row.核验状态} />
                          </div>
                          <h3 className="font-medium text-gray-900 text-sm">
                            {row.文献名 ? highlightText(row.文献名, searchTerm) : <span className="text-gray-300">（题名未著录）</span>}
                          </h3>
                          <p className="text-xs text-gray-500 mt-1">
                            {[row.责任者, row.出版社, row.年份 ? `${row.年份}年` : ''].filter(Boolean).join(' · ') || '出版信息未著录'}
                          </p>
                          {row['ISBN/ISSN编号'] && (
                            <p className="text-xs text-gray-400 mt-0.5 font-mono">ISBN {row['ISBN/ISSN编号']}</p>
                          )}
                        </div>
                        {row.豆瓣链接 && (
                          <a
                            href={row.豆瓣链接}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-blue-600 hover:underline flex-shrink-0"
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
                <div className="px-4 py-4 border-t border-gray-200 flex flex-col sm:flex-row items-center justify-between gap-3 bg-gray-50/50">
                  <p className="text-sm text-gray-500">
                    显示 {(currentPage - 1) * itemsPerPage + 1} - {Math.min(currentPage * itemsPerPage, filteredData.length)} 条，共 {filteredData.length} 条
                  </p>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setCurrentPage(1)}
                      disabled={currentPage === 1}
                      className="px-2 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="第一页"
                    >
                      «
                    </button>
                    <button
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="上一页"
                    >
                      ‹
                    </button>
                    {pageNumbers().map(page => (
                      <button
                        key={page}
                        onClick={() => setCurrentPage(page)}
                        className={`w-8 h-8 text-sm rounded-lg transition-colors ${
                          currentPage === page
                            ? 'bg-blue-500 text-white shadow-sm'
                            : 'hover:bg-white border border-transparent hover:border-gray-300 text-gray-600'
                        }`}
                      >
                        {page}
                      </button>
                    ))}
                    <button
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                      className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="下一页"
                    >
                      ›
                    </button>
                    <button
                      onClick={() => setCurrentPage(totalPages)}
                      disabled={currentPage === totalPages}
                      className="px-2 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      aria-label="最后一页"
                    >
                      »
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* 底部 */}
        <div className="mt-6 text-center text-sm text-gray-400 pb-8">
          <p>书目数据由 books.json 异步加载，无需上传文件即可直接搜索</p>
          <p className="mt-1">支持按索书号、文献名、责任者、出版社、ISBN/ISSN编号、核验状态等多字段检索</p>
        </div>
          </>
        )}
      </main>

      {/* 图书详情弹窗 */}
      {selectedBook && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          onClick={() => setSelectedBook(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            {/* 弹窗头部 */}
            <div className={`px-6 py-4 ${selectedBook.在库状态 === '在库' ? 'bg-gradient-to-r from-green-50 to-emerald-50' : 'bg-gradient-to-r from-orange-50 to-amber-50'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-4 min-w-0">
                  <BookCover book={selectedBook} className="w-20 h-[108px] mt-1" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-1">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 font-mono text-sm font-bold tracking-wide shadow-sm">
                        <span className="text-[11px] font-sans font-normal text-amber-700">索书号</span>
                        {selectedBook.编号}
                      </span>
                      <StockBadge status={selectedBook.在库状态} />
                      <VerifyBadge status={selectedBook.核验状态} />
                    </div>
                    <h2 className="text-lg font-bold text-gray-900 break-words">
                      {selectedBook.文献名 || '（题名未著录）'}
                    </h2>
                    <p className="text-sm text-gray-500 mt-0.5">{selectedBook.责任者 || '责任者未著录'}</p>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedBook(null)}
                  className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/60 text-gray-400 hover:text-gray-600 transition-colors flex-shrink-0"
                  aria-label="关闭"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>

            {/* 弹窗内容 */}
            <div className="p-6 space-y-3">
              <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <span className="text-gray-400 text-sm w-24 flex-shrink-0">出版社</span>
                <span className="text-sm text-gray-700">{selectedBook.出版社 || '—'}</span>
              </div>
              <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <span className="text-gray-400 text-sm w-24 flex-shrink-0">出版年份</span>
                <span className="text-sm text-gray-700">{selectedBook.年份 ? `${selectedBook.年份}年` : '—'}</span>
              </div>
              <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <span className="text-gray-400 text-sm w-24 flex-shrink-0">豆瓣条目</span>
                {selectedBook.豆瓣链接 ? (
                  <a
                    href={selectedBook.豆瓣链接}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-blue-600 hover:underline break-all"
                  >
                    {selectedBook.豆瓣链接}
                  </a>
                ) : (
                  <span className="text-sm text-gray-400">暂无链接</span>
                )}
              </div>
              <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <span className="text-gray-400 text-sm w-24 flex-shrink-0">ISBN/ISSN</span>
                <span className="text-sm text-gray-700 font-mono break-all">{selectedBook['ISBN/ISSN编号'] || '—'}</span>
              </div>
              <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <span className="text-gray-400 text-sm w-24 flex-shrink-0">在库状态</span>
                <span className={`text-sm font-medium ${selectedBook.在库状态 === '在库' ? 'text-green-600' : 'text-orange-600'}`}>
                  {selectedBook.在库状态}
                </span>
              </div>
              {selectedBook.借用人 && (
                <div className="flex items-center gap-3 p-3 bg-orange-50 rounded-xl border border-orange-100">
                  <span className="text-orange-400 text-sm w-24 flex-shrink-0">借用人</span>
                  <span className="text-sm text-orange-700 font-medium">{selectedBook.借用人}</span>
                </div>
              )}

              {/* 核验信息 */}
              <div className="pt-2">
                <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">出版信息核验</h3>
                <div className="space-y-2">
                  {selectedBook.核验来源 && (
                    <div className="p-3 bg-gray-50 rounded-xl">
                      <p className="text-xs text-gray-400 mb-1">核验来源</p>
                      <p className="text-sm text-gray-700 break-words">{selectedBook.核验来源}</p>
                    </div>
                  )}
                  {selectedBook.核验说明 && (
                    <div className="p-3 bg-gray-50 rounded-xl">
                      <p className="text-xs text-gray-400 mb-1">核验说明</p>
                      <p className="text-sm text-gray-700 whitespace-pre-wrap break-words">{selectedBook.核验说明}</p>
                    </div>
                  )}
                  {selectedBook.候选记录 && (
                    <div className="p-3 bg-amber-50/70 border border-amber-100 rounded-xl">
                      <p className="text-xs text-amber-600 mb-1">候选记录（未采信）</p>
                      <p className="text-sm text-gray-700 whitespace-pre-wrap break-words">{selectedBook.候选记录}</p>
                    </div>
                  )}
                  {selectedBook.馆藏记录 && (
                    <a
                      href={selectedBook.馆藏记录}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline"
                    >
                      查看上海图书馆馆藏记录 ↗
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
