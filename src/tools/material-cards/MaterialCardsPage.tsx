import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  SearchBox,
  Select,
  Spinner,
  Switch,
  Textarea,
} from '@fluentui/react-components';
import {
  ArrowDownloadRegular,
  ArrowSortDownRegular,
  DocumentTableRegular,
  ImageRegular,
  OpenRegular,
  SettingsRegular,
} from '@fluentui/react-icons';

import type { ToolPageProps } from '../types';
import { Badge, EmptyState, Metrics, Notice } from '../../components/ui';
import { formatCount, formatMoney, formatNumber, formatPercent } from '../../core/format';
import { decodeBytes, encodingLabel, type DetectedEncoding } from '../../core/tabular/encoding';
import {
  FIELD_LABELS,
  applyFilters,
  autoDetectColumns,
  buildRecords,
  type AssetRecord,
  type ColumnMap,
  type SortField,
} from '../../core/tabular/records';
import { parseTabular, type Delimiter, type ParsedTable } from '../../core/tabular/parse';
import { isWorkbookFile, mergeSheets, parseWorkbook, type SheetResult } from '../../core/tabular/xlsx';
import { downloadCsv } from '../../core/tabular/csvExport';

const PAGE_SIZE = 20;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_WORKBOOK_BYTES = 60 * 1024 * 1024;
const AGGREGATE_KEY = 'cards.aggregate';

const SAMPLE = `素材URL\t素材ID\t展现\t点击\t消费\t点击率
https://example.com/a-300KB.jpg\t春季主视觉 A\t128400\t3210\t8420.5\t2.50%
https://example.com/b-500KB.png\t春季主视觉 B\t95300\t1890\t5210.8\t1.98%
https://example.com/video.mp4\t短视频 15s\t248000\t7800\t19240.0\t3.15%
https://example.com/c-300KB.jpg\t春季主视觉 C\t42100\t640\t1980.2\t1.52%`;

type FilterMode = 'all' | 'ctr' | 'impressions' | 'cost';

export default function MaterialCardsPage({ setStatus, registerCommands, onNotify }: ToolPageProps) {
  const [, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [encoding, setEncoding] = useState<DetectedEncoding | null>(null);
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [map, setMap] = useState<ColumnMap | null>(null);
  const [aggregate, setAggregate] = useState<boolean>(() => {
    try {
      return localStorage.getItem('toolbox.' + AGGREGATE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [sortField, setSortField] = useState<SortField>('cost');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [count, setCount] = useState(PAGE_SIZE);
  const [detail, setDetail] = useState<AssetRecord | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  /** 首页内联粘贴框的内容 */
  const [homePaste, setHomePaste] = useState('');
  const [, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** xlsx 的各个工作表；CSV/TSV 导入时为空 */
  const [sheetResults, setSheetResults] = useState<SheetResult[]>([]);
  /** 当前激活的工作表索引，"__all__" 表示合并全部 */
  const [activeSheet, setActiveSheet] = useState<string>('__all__');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  /* ── 载入与解析 ───────────────────────────────────────────── */

  const applyText = useCallback(
    (raw: string, source: string, nextEncoding: DetectedEncoding | null) => {
      const trimmed = raw.trim();
      if (!trimmed) {
        onNotify('没有可解析的内容', 'warning');
        return;
      }
      const parsed = parseTabular(trimmed);
      if (!parsed.header.length) {
        onNotify('没有识别出任何列，请检查文件格式', 'error');
        return;
      }
      // 粘贴/CSV 导入是全新数据源，必须清掉上一个 xlsx 的工作表，
      // 否则工作表切换条会残留旧表，点一下就把旧数据切回来。
      setSheetResults([]);
      setActiveSheet('__all__');
      setText(raw);
      setFileName(source);
      setEncoding(nextEncoding);
      setTable(parsed);
      setMap(autoDetectColumns(parsed.header));
      setCount(PAGE_SIZE);
      setNotice(null);
      setStatus(`${encodingLabel(nextEncoding ?? 'utf-8')} · ${delimiterLabel(parsed.delimiter)} · ${parsed.rows.length} 行`);
      onNotify(`已解析 ${parsed.rows.length} 行 · ${parsed.header.length} 列`, 'success');
    },
    [onNotify, setStatus],
  );

  const handleFile = useCallback(
    async (file: File) => {
      // xlsx / xls 走工作簿解析（允许更大体积）
      if (isWorkbookFile(file)) {
        if (file.size > MAX_WORKBOOK_BYTES) {
          onNotify('工作簿超过 60MB，请拆分后再导入', 'error');
          return;
        }
        setBusy(true);
        try {
          const buffer = await file.arrayBuffer();
          const workbook = parseWorkbook(buffer, file.name);
          if (workbook.sheets.length === 0) {
            onNotify('工作簿里没有可解析的数据表', 'error');
            return;
          }
          setSheetResults(workbook.sheets);
          setActiveSheet('__all__');
          const merged = mergeSheets(workbook.sheets);
          if (!merged) return;
          setText('');
          setFileName(
            workbook.sheets.length > 1
              ? `${file.name}（${workbook.sheets.length} 个工作表已合并）`
              : file.name,
          );
          setEncoding(null);
          setTable(merged);
          setMap(autoDetectColumns(merged.header));
          setCount(PAGE_SIZE);
          setNotice(
            workbook.legacy
              ? '这是旧版 .xls 文件，已按兼容模式解析；公式结果以最后一次保存的缓存值为准。'
              : null,
          );
          setStatus(
            `XLSX · ${workbook.sheets.length} 个工作表 · ${merged.rows.length} 行`,
          );
          onNotify(
            `已解析 ${workbook.sheets.length} 个工作表，共 ${merged.rows.length} 行`,
            'success',
          );
        } catch (error) {
          onNotify(
            error instanceof Error ? `工作簿解析失败：${error.message}` : '工作簿解析失败',
            'error',
          );
        } finally {
          setBusy(false);
        }
        return;
      }

      if (file.size > MAX_FILE_BYTES) {
        onNotify('文件超过 15MB，请拆分后再导入', 'error');
        return;
      }
      setBusy(true);
      try {
        const buffer = await file.arrayBuffer();
        const decoded = decodeBytes(buffer);
        setSheetResults([]);
        setActiveSheet('__all__');
        applyText(decoded.text, file.name, decoded.encoding);
      } catch (error) {
        onNotify(error instanceof Error ? error.message : '读取失败', 'error');
      } finally {
        setBusy(false);
      }
    },
    [applyText, onNotify, setStatus],
  );

  const handleFiles = useCallback(
    async (files: File[]) => {
      const target =
        files.find((file) => /\.(xlsx|xlsm|xls)$/i.test(file.name)) ??
        files.find((file) => /\.(csv|tsv|txt)$/i.test(file.name)) ??
        files[0];
      if (target) await handleFile(target);
    },
    [handleFile],
  );

  // 全局拖放
  useEffect(() => {
    let depth = 0;
    const onEnter = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      depth += 1;
      setDragging(true);
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      depth = 0;
      setDragging(false);
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      void handleFiles(Array.from(event.dataTransfer.files));
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleFiles]);

  /* ── 记录与派生 ───────────────────────────────────────────── */

  const records = useMemo(() => {
    if (!table || !map) return [];
    return buildRecords(table.rows, table.header, { map, aggregate });
  }, [table, map, aggregate]);

  const filtered = useMemo(() => {
    let list = records;
    if (search.trim()) {
      const keyword = search.trim().toLowerCase();
      list = list.filter(
        (record) =>
          record.id.toLowerCase().includes(keyword) || record.url.toLowerCase().includes(keyword),
      );
    }
    list = applyFilters(list, {
      mode: filterMode,
      sortField,
    });
    return list;
  }, [records, search, filterMode, sortField]);

  const sorted = useMemo(() => {
    const factor = sortDirection === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => (a[sortField] - b[sortField]) * factor);
  }, [filtered, sortField, sortDirection]);

  const visible = useMemo(() => sorted.slice(0, count), [sorted, count]);

  useEffect(() => {
    setCount(PAGE_SIZE);
    // 切换工作表（table 变化）也要回到第一页，
    // 否则新表沿用上一张表滚出来的条数，会多渲染一截。
  }, [search, filterMode, sortField, sortDirection, aggregate, table]);

  // 触底加载
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setCount((prev) => (prev < sorted.length ? prev + PAGE_SIZE : prev));
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [sorted.length]);

  useEffect(() => {
    try {
      localStorage.setItem('toolbox.' + AGGREGATE_KEY, String(aggregate));
    } catch {
      /* ignore */
    }
  }, [aggregate]);

  /* ── 导出 ─────────────────────────────────────────────────── */

  const handleExport = useCallback(() => {
    if (sorted.length === 0) {
      onNotify('没有可导出的数据', 'warning');
      return;
    }
    downloadCsv(sorted);
    onNotify(`已导出 ${sorted.length} 条记录`, 'success');
  }, [sorted, onNotify]);

  /* ── 命令栏 ───────────────────────────────────────────────── */

  useEffect(() => {
    registerCommands([
      {
        id: 'import',
        label: '导入 CSV',
        icon: DocumentTableRegular,
        appearance: 'primary',
        onClick: () => fileInputRef.current?.click(),
      },
      {
        id: 'paste',
        label: '粘贴数据',
        icon: ImageRegular,
        onClick: () => setPasteOpen(true),
      },
      {
        id: 'export',
        label: '导出 CSV',
        icon: ArrowDownloadRegular,
        disabled: sorted.length === 0,
        onClick: handleExport,
      },
      {
        id: 'reload-demo',
        label: '载入示例',
        icon: SettingsRegular,
        overflow: true,
        onClick: () => applyText(SAMPLE, '示例数据', 'utf-8'),
      },
    ]);
  }, [registerCommands, sorted.length, handleExport, applyText]);

  useEffect(() => {
    if (!table) setStatus('就绪 · 导入 CSV / TSV，或粘贴表格数据');
  }, [table, setStatus]);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,.xlsm,.xls,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        hidden
        onChange={(event) => {
          if (event.target.files) void handleFiles(Array.from(event.target.files));
          event.target.value = '';
        }}
      />

      {!table ? (
        <div className="tb-home">
        <div className="tb-surface">
          <div className="tb-surface__body" style={{ padding: 0 }}>
            <EmptyState
              icon={<DocumentTableRegular />}
              title="导入投放报表"
              text={
                <>
                  支持 CSV / TSV / TXT（≤15MB）。自动识别 UTF-8 / GB18030 编码、制表符或逗号分隔，
                  并在前 60 行中定位表头。多文件可用于合并同一素材的多日数据。
                </>
              }
              actions={
                <>
                  <Button
                    appearance="primary"
                    icon={<DocumentTableRegular />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    导入文件
                  </Button>
                  <Button icon={<ImageRegular />} onClick={() => setPasteOpen(true)}>
                    粘贴数据
                  </Button>
                  <Button appearance="subtle" onClick={() => applyText(SAMPLE, '示例数据', 'utf-8')}>
                    载入示例
                  </Button>
                </>
              }
            />
          </div>
        </div>

          {/* 首页直接粘贴：不必再点按钮开弹窗 */}
          <div className="tb-paste-inline">
            <div className="tb-paste-inline__head">
              <span className="tb-paste-inline__title">
                <ImageRegular /> 或直接粘贴表格数据
              </span>
              <span className="tb-muted">
                从 Excel / 报表系统复制后粘贴到下方，制表符或逗号分隔均可
              </span>
            </div>
            <Textarea
              value={homePaste}
              onChange={(_, data) => setHomePaste(data.value)}
              rows={5}
              placeholder={'素材URL\t素材ID\t展现\t点击\t消费\nhttps://…\t素材 A\t12000\t300\t520.00'}
              style={{ fontFamily: 'var(--fontFamilyMonospace)' }}
            />
            <div className="tb-paste-inline__actions">
              <Button
                appearance="primary"
                disabled={!homePaste.trim()}
                onClick={() => applyText(homePaste, '手动粘贴', 'utf-8')}
              >
                解析并生成卡片
              </Button>
              <Button
                appearance="subtle"
                disabled={!homePaste.trim()}
                onClick={() => setHomePaste('')}
              >
                清空
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="tb-page tb-page--single">
          <div className="tb-page__main">
            {notice && <Notice tone="warning">{notice}</Notice>}

            <div className="tb-surface">
              <div className="tb-surface__header">
                <h2 className="tb-surface__title">
                  数据源
                  <span className="tb-muted" style={{ fontWeight: 'normal' }}>
                    {fileName || '手动粘贴'}
                  </span>
                </h2>
                <div className="tb-row">
                  {sheetResults.length > 0 ? (
                    <Badge tone="info">
                      XLSX · {sheetResults.length} 个工作表
                    </Badge>
                  ) : (
                    <>
                      {encoding && <Badge tone="info">{encodingLabel(encoding)}</Badge>}
                      <Badge tone="neutral">{delimiterLabel(table.delimiter)}</Badge>
                    </>
                  )}
                  <Badge tone="neutral">{table.rows.length} 行</Badge>
                  <Button
                    size="small"
                    appearance="subtle"
                    onClick={() => {
                      setTable(null);
                      setMap(null);
                      setText('');
                      setFileName('');
                      setEncoding(null);
                      setSheetResults([]);
                      setActiveSheet('__all__');
                    }}
                  >
                    清除
                  </Button>
                </div>
              </div>

              <div className="tb-surface__body" style={{ paddingTop: 12 }}>
                {sheetResults.length > 1 && (
                  <div className="tb-sheetbar" role="tablist" aria-label="工作表">
                    <span className="tb-muted" style={{ marginRight: 4 }}>
                      工作表
                    </span>
                    <button
                      type="button"
                      role="tab"
                      className="tb-sheetbar__item"
                      aria-selected={activeSheet === '__all__'}
                      onClick={() => {
                        setActiveSheet('__all__');
                        const merged = mergeSheets(sheetResults);
                        if (merged) {
                          setTable(merged);
                          setMap(autoDetectColumns(merged.header));
                          setCount(PAGE_SIZE);
                          setStatus(
                            `XLSX · ${sheetResults.length} 个工作表已合并 · ${merged.rows.length} 行`,
                          );
                        }
                      }}
                    >
                      合并全部（{sheetResults.reduce((sum, item) => sum + item.table.rows.length, 0)} 行）
                    </button>
                    {sheetResults.map((sheet) => (
                      <button
                        key={sheet.name}
                        type="button"
                        role="tab"
                        className="tb-sheetbar__item"
                        aria-selected={activeSheet === sheet.name}
                        onClick={() => {
                          setActiveSheet(sheet.name);
                          setTable(sheet.table);
                          setMap(autoDetectColumns(sheet.table.header));
                          setCount(PAGE_SIZE);
                          setStatus(
                            `XLSX · ${sheet.name} · ${sheet.table.rows.length} 行`,
                          );
                        }}
                      >
                        {sheet.name}
                        <span className="tb-sheetbar__count">{sheet.table.rows.length}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="tb-toolbar" style={{ marginBottom: 10 }}>
                  <Popover>
                    <PopoverTrigger disableButtonEnhancement>
                      <Button size="small" icon={<SettingsRegular />}>
                        列映射
                      </Button>
                    </PopoverTrigger>
                    <PopoverSurface style={{ minWidth: 280 }}>
                      <div className="tb-stack" style={{ gap: 8 }}>
                        {(Object.keys(FIELD_LABELS) as (keyof ColumnMap)[]).map((field) => (
                          <Field key={field} label={FIELD_LABELS[field]}>
                            <Select
                              size="small"
                              value={String(map?.[field] ?? -1)}
                              onChange={(_, data) => {
                                if (!map) return;
                                setMap({ ...map, [field]: Number(data.value) });
                              }}
                            >
                              <option value="-1">不使用</option>
                              {table.header.map((name, index) => (
                                <option key={`${name}-${index}`} value={index}>
                                  {name}
                                </option>
                              ))}
                            </Select>
                          </Field>
                        ))}
                      </div>
                    </PopoverSurface>
                  </Popover>

                  <Select
                    size="small"
                    value={sortField}
                    onChange={(_, data) => setSortField(data.value as SortField)}
                    aria-label="排序字段"
                    style={{ width: 130 }}
                  >
                    <option value="cost">按消费</option>
                    <option value="impressions">按展现</option>
                    <option value="ctr">按点击率</option>
                  </Select>
                  <Button
                    size="small"
                    icon={<ArrowSortDownRegular />}
                    onClick={() => setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                  >
                    {sortDirection === 'desc' ? '降序' : '升序'}
                  </Button>

                  <Select
                    size="small"
                    value={filterMode}
                    onChange={(_, data) => setFilterMode(data.value as FilterMode)}
                    aria-label="筛选"
                    style={{ width: 150 }}
                  >
                    <option value="all">全部素材</option>
                    <option value="ctr">仅展现 &gt; 1000</option>
                    <option value="impressions">仅展现 &gt; 10000</option>
                    <option value="cost">仅消费 &gt; 100</option>
                  </Select>

                  <Switch
                    checked={aggregate}
                    onChange={(_, data) => setAggregate(data.checked)}
                    label="按素材聚合"
                  />

                  <div className="tb-toolbar__spacer" />
                  <SearchBox
                    size="small"
                    placeholder="搜索素材 ID / URL"
                    value={search}
                    onChange={(_, data) => setSearch(data.value)}
                    style={{ width: 190 }}
                  />
                </div>
              </div>
            </div>

            {sorted.length === 0 ? (
              <div className="tb-surface">
                <div className="tb-surface__body">
                  <Notice tone="warning">
                    当前筛选条件下没有素材。请调低筛选门槛、清空搜索词，或关闭聚合。
                  </Notice>
                </div>
              </div>
            ) : (
              <>
                <div className="tb-grid">
                  {visible.map((record) => (
                    <Card key={record.key} record={record} onOpen={() => setDetail(record)} />
                  ))}
                </div>
                <div ref={sentinelRef} style={{ height: 1 }} />
                {count < sorted.length && (
                  <div className="tb-row" style={{ justifyContent: 'center' }}>
                    <Spinner size="tiny" />
                    <span className="tb-muted">正在加载更多…</span>
                  </div>
                )}
              </>
            )}
          </div>

        </div>
      )}

      {/* 粘贴数据 */}
      <Dialog open={pasteOpen} onOpenChange={(_, data) => !data.open && setPasteOpen(false)} modalType="modal">
        <DialogSurface style={{ maxWidth: 720 }}>
          <DialogBody>
            <DialogTitle>粘贴表格数据</DialogTitle>
            <DialogContent>
              <Field
                label="从 Excel 或报表系统复制的内容"
                hint="支持制表符或逗号分隔；会自动跳过“数据生成时间”等前导行。"
              >
                <Textarea
                  value={pasteText}
                  onChange={(_, data) => setPasteText(data.value)}
                  rows={12}
                  placeholder={'素材URL\t素材ID\t展现\t点击\t消费\nhttps://…\t素材 A\t12000\t300\t520.00'}
                  style={{ fontFamily: 'var(--fontFamilyMonospace)' }}
                />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setPasteOpen(false)}>取消</Button>
              <Button
                appearance="primary"
                disabled={!pasteText.trim()}
                onClick={() => {
                  applyText(pasteText, '手动粘贴', 'utf-8');
                  setPasteOpen(false);
                }}
              >
                解析
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {/* 详情 */}
      <Dialog open={Boolean(detail)} onOpenChange={(_, data) => !data.open && setDetail(null)}>
        <DialogSurface style={{ maxWidth: 760 }}>
          <DialogBody>
            <DialogTitle>{detail?.id || '素材详情'}</DialogTitle>
            <DialogContent>
              {detail && (
                <div className="tb-stack">
                  {/* 弹窗专用容器：不加 max-height / overflow，
                      让视频与图片按自身比例完整铺开，不出滚动条 */}
                  <div className="tb-detail-media">
                    <MediaPreview record={detail} large autoPlay showControls />
                  </div>
                  <Metrics
                    items={[
                      { label: '展现', value: formatNumber(detail.impressions) },
                      { label: '点击', value: formatNumber(detail.clicks) },
                      { label: '消费', value: formatMoney(detail.cost) },
                      { label: '点击率', value: formatPercent(detail.ctr, 2) },
                    ]}
                  />
                  <div className="tb-stack" style={{ gap: 4 }}>
                    <div className="tb-row">
                      <span className="tb-muted" style={{ minWidth: 76 }}>
                        素材 URL
                      </span>
                      <span className="tb-mono" style={{ wordBreak: 'break-all' }}>
                        {detail.url || '—'}
                      </span>
                    </div>
                    <div className="tb-row">
                      <span className="tb-muted" style={{ minWidth: 76 }}>
                        合并行数
                      </span>
                      <span>{detail.mergedRows}</span>
                    </div>
                  </div>
                  {table && (
                    <details>
                      <summary className="tb-muted" style={{ cursor: 'pointer' }}>
                        原始行数据
                      </summary>
                      <pre className="tb-codeblock" style={{ marginTop: 8 }}>
                        {table.header.map((name, i) => `${name}: ${detail.raw[i] ?? ''}`).join('\n')}
                      </pre>
                    </details>
                  )}
                </div>
              )}
            </DialogContent>
            <DialogActions>
              {detail?.url && (
                <Button
                  icon={<OpenRegular />}
                  onClick={() => window.open(detail.url, '_blank', 'noopener,noreferrer')}
                >
                  打开素材
                </Button>
              )}
              <Button
                appearance="primary"
                onClick={() => {
                  if (detail?.url) void copyText(detail.url);
                  setDetail(null);
                }}
              >
                复制 URL 并关闭
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {/* 拖入反馈：与压缩器一致的全屏遮罩 */}
      {dragging && (
        <div className="tb-drop-overlay" aria-hidden="true">
          <div className="tb-drop-overlay__box">
            <span className="tb-drop-overlay__icon">
              <DocumentTableRegular />
            </span>
            <div className="tb-drop-overlay__title">松开即可导入报表</div>
            <div className="tb-drop-overlay__hint">
              支持 CSV / TSV / TXT / XLSX / XLS，自动识别编码、分隔符与表头
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ── 卡片 ─────────────────────────────────────────────────── */

function Card({ record, onOpen }: { record: AssetRecord; onOpen: () => void }) {
  return (
    <button type="button" className="tb-card" onClick={onOpen}>
      <div style={{ position: 'relative' }}>
        <MediaPreview record={record} hoverPlay />
        <span className="tb-media__badge">{mediaType(record.url)}</span>
      </div>
      <div className="tb-card__body">
        <div className="tb-card__title" title={record.id}>
          {record.id || '未命名素材'}
        </div>
        <div className="tb-card__stats">
          <div>
            <div className="tb-stat__label">展现</div>
            <div className="tb-stat__value">{formatCount(record.impressions)}</div>
          </div>
          <div>
            <div className="tb-stat__label">点击</div>
            <div className="tb-stat__value">{formatCount(record.clicks)}</div>
          </div>
          <div>
            <div className="tb-stat__label">消费</div>
            <div className="tb-stat__value">{formatMoney(record.cost)}</div>
          </div>
          <div>
            <div className="tb-stat__label">点击率</div>
            <div className="tb-stat__value">{formatPercent(record.ctr, 2)}</div>
          </div>
        </div>
      </div>
    </button>
  );
}

/**
 * 素材预览。
 * hoverPlay：鼠标进入卡片时静音播放，离开暂停（同时只允许一个在播）。
 * autoPlay：弹窗内打开即静音循环播放。
 */
function MediaPreview({
  record,
  large,
  hoverPlay,
  autoPlay,
  showControls,
}: {
  record: AssetRecord;
  large?: boolean;
  hoverPlay?: boolean;
  autoPlay?: boolean;
  /** 弹窗内显示原生播放控件 */
  showControls?: boolean;
}) {
  const urls = splitUrls(record.url);
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /**
   * 卡片固定 16:9 画框，素材 contain 在框内；
   * 弹窗里不设比例与高度上限，按素材原始比例完整铺开。
   */
  const mediaStyle = large ? { width: '100%' } : undefined;

  // 卡片悬停播放：进入播放、离开暂停，音量始终为 0
  useEffect(() => {
    if (!hoverPlay) return;
    const video = videoRef.current;
    if (!video) return;
    const container = video.parentElement;
    if (!container) return;

    const play = () => {
      // 先让其他视频停下，保证只有鼠标所在的那张在动
      pauseOtherVideos(container);
      video.muted = true;
      const started = video.play();
      if (started && typeof started.catch === 'function') started.catch(() => {});
    };
    const pause = () => {
      video.pause();
      video.currentTime = 0;
    };

    container.addEventListener('mouseenter', play);
    container.addEventListener('mouseleave', pause);
    return () => {
      container.removeEventListener('mouseenter', play);
      container.removeEventListener('mouseleave', pause);
      video.pause();
    };
  }, [hoverPlay, urls.join('|')]);

  // 弹窗内自动静音播放
  useEffect(() => {
    if (!autoPlay) return;
    const video = videoRef.current;
    if (!video) return;
    video.muted = true;
    video.loop = true;
    const started = video.play();
    if (started && typeof started.catch === 'function') started.catch(() => {});
  }, [autoPlay, urls.join('|')]);

  // 有 URL 但加载不出来（防盗链、已过期等）：
  // 给一个可点开的链接，比只写「加载失败」有用。
  if (failed && urls.length > 0) {
    return (
      <div className="tb-media" style={mediaStyle}>
        <a
          className="tb-media__placeholder"
          href={urls[0]}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(event) => event.stopPropagation()}
        >
          <ImageRegular fontSize={28} />
          <span>无法预览，点击打开原始素材</span>
        </a>
      </div>
    );
  }

  if (urls.length === 0) {
    return (
      <div className="tb-media" style={mediaStyle}>
        <div className="tb-media__placeholder">
          <ImageRegular fontSize={28} />
          <span>无素材 URL</span>
        </div>
      </div>
    );
  }

  if (isVideoUrl(urls[0])) {
    return (
      <div className="tb-media" style={mediaStyle}>
        <video
          ref={videoRef}
          src={urls[0]}
          muted
          loop
          playsInline
          preload="metadata"
          controls={Boolean(showControls)}
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  if (urls.length > 1) {
    return (
      <div className="tb-media tb-media--multi" style={mediaStyle}>
        {urls.map((url) => (
          <img key={url} src={url} alt="" loading="lazy" onError={() => setFailed(true)} />
        ))}
      </div>
    );
  }

  return (
    <div className="tb-media" style={mediaStyle}>
      <img src={urls[0]} alt="" loading="lazy" onError={() => setFailed(true)} />
    </div>
  );
}

/* ── 工具函数 ─────────────────────────────────────────────── */

/** 让页面上除指定容器外的所有视频都暂停，避免多张卡片同时出声/耗电。 */
function pauseOtherVideos(except: Element): void {
  for (const video of document.querySelectorAll('video')) {
    if (except.contains(video)) continue;
    video.pause();
  }
}

function splitUrls(raw: string): string[] {
  return raw
    .split(';')
    .map((url) => url.trim())
    .filter(Boolean)
    .slice(0, 3);
}

function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov|m3u8)(\?|$)/i.test(url);
}

function mediaType(url: string): '视频' | '图片' | '无 URL' {
  if (!url) return '无 URL';
  return isVideoUrl(url) ? '视频' : '图片';
}

function delimiterLabel(delimiter: Delimiter): string {
  return delimiter === '\t' ? '制表符' : delimiter === ',' ? '逗号' : '分号';
}

async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

