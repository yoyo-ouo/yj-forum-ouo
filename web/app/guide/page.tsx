"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import RichContent from "@/components/ui/RichContent";
import { ListEmpty, ListLoading } from "@/components/ui/ListState";
import { apiErrorMessage, guideApi, GuideNodeDetail, GuideNodeItem } from "@/lib/api";
import { formatTime } from "@/lib/constants";
import { useFocusTrap } from "@/lib/useFocusTrap";

interface TreeNode {
  node: GuideNodeItem;
  children: TreeNode[];
}

/** 列表（已按 sort,id 升序）组装为多叉树；parent 缺失的节点作为根 */
function buildTree(nodes: GuideNodeItem[]): TreeNode[] {
  const map = new Map<string, TreeNode>();
  for (const n of nodes) map.set(n.id, { node: n, children: [] });
  const roots: TreeNode[] = [];
  for (const n of nodes) {
    const item = map.get(n.id)!;
    const parent = n.parent_id ? map.get(n.parent_id) : undefined;
    if (parent) parent.children.push(item);
    else roots.push(item);
  }
  return roots;
}

/** 论坛指南：左侧多层目录树（folder 展开/收起、doc 选中高亮），右侧 RichContent 正文 */
export default function GuidePage() {
  const [nodes, setNodes] = useState<GuideNodeItem[]>([]);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState(false);
  const [treeErrorText, setTreeErrorText] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [doc, setDoc] = useState<GuideNodeDetail | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState(false);
  const [docErrorText, setDocErrorText] = useState("");
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);
  // 移动端抽屉展开时锁定背景滚动
  useEffect(() => {
    if (!mobileTreeOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileTreeOpen]);
  // 请求序号：快速切换文档时丢弃过期响应
  const docSeqRef = useRef(0);
  // 目录请求序号：重试/卸载后丢弃过期响应
  const treeSeqRef = useRef(0);
  // 侧栏容器：移动端抽屉展开时启用焦点陷阱
  const sidebarRef = useRef<HTMLElement | null>(null);
  // 目录开关按钮：抽屉关闭后焦点归还目标
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  // 抽屉是否处于打开态（同步记录，供关闭回调判断是否真的需要归还焦点；
  // 初始默认选中文档也会调 openDoc，不能把焦点抢到关闭状的悬浮按钮上）
  const mobileTreeOpenRef = useRef(false);

  // 统一的关闭入口（Esc / 遮罩点击 / 选中目录项）：关闭后把焦点还给目录开关按钮
  const closeMobileTree = useCallback(() => {
    const wasOpen = mobileTreeOpenRef.current;
    mobileTreeOpenRef.current = false;
    setMobileTreeOpen(false);
    if (!wasOpen) return;
    // 等关闭态渲染完成（按钮从 display:none 恢复可见）后再聚焦
    window.setTimeout(() => {
      const btn = toggleRef.current;
      if (btn && btn.getClientRects().length > 0) btn.focus();
    }, 0);
  }, []);

  // 移动端抽屉：焦点陷阱 + Esc 关闭 + 关闭后焦点归还（桌面端 mobileTreeOpen 恒为 false）
  useFocusTrap(mobileTreeOpen, sidebarRef, {
    restoreFocus: true,
    onEscape: closeMobileTree,
  });

  const openDoc = useCallback(async (id: string) => {
    closeMobileTree();
    const seq = ++docSeqRef.current;
    setActiveId(id);
    setDocLoading(true);
    setDocError(false);
    setDocErrorText("");
    try {
      const r = await guideApi.getDoc(id);
      if (seq !== docSeqRef.current) return;
      setDoc(r.data.node);
    } catch (e) {
      if (seq !== docSeqRef.current) return;
      setDoc(null);
      setDocError(true);
      setDocErrorText(apiErrorMessage(e, "指南内容加载失败，请重试"));
    } finally {
      if (seq === docSeqRef.current) setDocLoading(false);
    }
  }, [closeMobileTree]);

  const loadTree = useCallback(async () => {
    const seq = ++treeSeqRef.current;
    setTreeLoading(true);
    setTreeError(false);
    setTreeErrorText("");
    try {
      const r = await guideApi.getTree();
      if (seq !== treeSeqRef.current) return;
      const list = r.data.nodes || [];
      setNodes(list);
      // 默认展开全部目录，方便一眼看到层级
      setExpanded(new Set(list.filter((n) => n.kind === "folder").map((n) => n.id)));
      // 默认选中第一篇文档（无文档时展示空态）
      const firstDoc = list.find((n) => n.kind === "doc");
      if (firstDoc) void openDoc(firstDoc.id);
    } catch (e) {
      if (seq !== treeSeqRef.current) return;
      setNodes([]);
      setTreeError(true);
      setTreeErrorText(apiErrorMessage(e, "指南目录加载失败，请重试"));
    } finally {
      if (seq === treeSeqRef.current) setTreeLoading(false);
    }
  }, [openDoc]);

  useEffect(() => {
    // 延后一个 tick 发起请求，避免在 effect 内同步触发加载态更新
    const t = window.setTimeout(() => void loadTree(), 0);
    return () => {
      window.clearTimeout(t);
      // 卸载/重跑时丢弃在途响应
      treeSeqRef.current += 1;
      docSeqRef.current += 1;
    };
  }, [loadTree]);

  const toggleFolder = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderTree = (list: TreeNode[], depth: number) => (
    <ul className="guide-tree">
      {list.map((t) => {
        const isFolder = t.node.kind === "folder";
        const isOpen = expanded.has(t.node.id);
        return (
          <li key={t.node.id} className="guide-tree-item">
            {isFolder ? (
              <button
                type="button"
                className="guide-tree-folder"
                style={{ paddingLeft: 10 + depth * 16 }}
                onClick={() => toggleFolder(t.node.id)}
                aria-expanded={isOpen}
              >
                <i className={`fa ${isOpen ? "fa-caret-down" : "fa-caret-right"} guide-tree-caret`} aria-hidden="true"></i>
                <i className="fa fa-folder-o guide-tree-icon" aria-hidden="true"></i>
                <span className="guide-tree-text">{t.node.title}</span>
              </button>
            ) : (
              <button
                type="button"
                className={`guide-tree-doc ${activeId === t.node.id ? "active" : ""}`}
                style={{ paddingLeft: 10 + depth * 16 + 18 }}
                aria-current={activeId === t.node.id ? "true" : undefined}
                onClick={() => {
                  // 已是当前文档且已加载成功：不重复请求
                  if (activeId === t.node.id && doc && !docLoading) return;
                  void openDoc(t.node.id);
                }}
              >
                <i className="fa fa-file-text-o guide-tree-icon" aria-hidden="true"></i>
                <span className="guide-tree-text">{t.node.title}</span>
              </button>
            )}
            {t.children.length > 0 && (isFolder ? isOpen : true) && renderTree(t.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="forum-container guide-page">
      <div className="forum-header">
        <h1 className="forum-title">论坛指南</h1>
        <p className="forum-subtitle">使用说明与玩法介绍</p>
      </div>

      <div className="guide-layout">
        {/* 窄屏：目录折叠开关（桌面隐藏；抽屉打开时隐藏按钮但保留 DOM 节点，便于关闭后归还焦点） */}
        <button
          ref={toggleRef}
          type="button"
          className={`guide-tree-toggle ${mobileTreeOpen ? "is-open" : ""}`}
          onClick={() => {
            mobileTreeOpenRef.current = true;
            setMobileTreeOpen(true);
          }}
          aria-expanded={mobileTreeOpen}
          aria-controls="guide-sidebar"
        >
          <i className="fa fa-folder-o" aria-hidden="true"></i>
          展开目录
        </button>

        {/* 移动端右侧抽屉遮罩：点击关闭目录（键盘用户可用 Esc / 选择文档关闭） */}
        <button
          type="button"
          className={`guide-drawer-overlay ${mobileTreeOpen ? "open" : ""}`}
          onClick={closeMobileTree}
          tabIndex={-1}
          aria-hidden="true"
        ></button>

        <aside
          ref={sidebarRef}
          id="guide-sidebar"
          className={`guide-sidebar ${mobileTreeOpen ? "open" : ""}`}
          aria-label="指南目录"
          role={mobileTreeOpen ? "dialog" : undefined}
          aria-modal={mobileTreeOpen ? "true" : undefined}
        >
          {treeLoading ? (
            <ListLoading />
          ) : treeError ? (
            <div className="guide-error" role="alert">
              <p className="guide-error-text">
                <i className="fa fa-exclamation-circle" aria-hidden="true"></i> {treeErrorText || "指南目录加载失败，请重试"}
              </p>
              <button type="button" className="guide-retry-btn" onClick={() => void loadTree()}>
                重试
              </button>
            </div>
          ) : nodes.length === 0 ? (
            <ListEmpty text="暂无指南内容" />
          ) : (
            renderTree(buildTree(nodes), 0)
          )}
        </aside>

        <section className="guide-content" aria-label="指南正文">
          {docLoading ? (
            <ListLoading />
          ) : docError ? (
            <div className="guide-error" role="alert">
              <p className="guide-error-text">
                <i className="fa fa-exclamation-circle" aria-hidden="true"></i> {docErrorText || "指南内容加载失败，请重试"}
              </p>
              <button type="button" className="guide-retry-btn" onClick={() => { if (activeId) void openDoc(activeId); }}>
                重试
              </button>
            </div>
          ) : !doc ? (
            <ListEmpty text="请从左侧目录选择一篇指南" />
          ) : (
            <article className="guide-doc">
              <h2 className="guide-doc-title">{doc.title}</h2>
              {doc.updated_at && <div className="guide-doc-meta">更新于 {formatTime(doc.updated_at)}</div>}
              <RichContent content={doc.content} className="guide-doc-body" />
            </article>
          )}
        </section>
      </div>
    </div>
  );
}
