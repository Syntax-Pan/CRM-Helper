// ==UserScript==
// @name         SYNTAX CRM Helper (布局 + Daily Code + 工单提取)
// @namespace    https://syntaxprinting.com.cn/
// @version      1.0.0
// @description  集成「首页 / Call列表」实时 HP Daily Code（点击刷新复制）、多套屏幕列布局配置，以及工单详情页/弹窗一键提取复制 Copy Info 功能。
// @author       Pan Zongqi
// @match        https://syntaxprinting.com.cn/*
// @grant        none
// @updateURL    https://raw.githubusercontent.com/Syntax-Pan/CRM-Helper/refs/heads/main/syntax_crm_helper_user.js
// @downloadURL  https://raw.githubusercontent.com/Syntax-Pan/CRM-Helper/refs/heads/main/syntax_crm_helper_user.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ==================== 常量定义 ====================
  const LEGACY_KEY_V1 = 'syn_call_list_layout_config_v1';
  const STORAGE_KEY_V2 = 'syn_call_list_layout_profiles_v2';
  const COPY_BTN_POS_KEY = 'syn_copy_info_btn_pos_v1';

  const BAR_ID = 'syn-layout-helper-bar';
  const CODE_BOX_ID = 'syn-daily-code-box';
  const MODAL_ID = 'syn-layout-helper-modal';
  const STYLE_ID = 'syn-layout-helper-style';
  const COPY_BTN_ID = 'syn-copy-info-btn';

  let lastRoute = '';
  let autoAppliedForCurrentTable = false;
  let codeObserver = null;

  // ==================== 通用工具（提示 & 剪贴板 & 可见性） ====================
  function showToast(msg, type = 'success') {
    const div = document.createElement('div');
    div.className = `syn-toast ${type}`;
    div.textContent = msg;
    document.body.appendChild(div);
    setTimeout(() => div.remove(), 2400);
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        // 降级到 execCommand
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) {
      throw new Error('浏览器拒绝写入剪贴板');
    }
    return true;
  }

  function isElementVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  // ==================== 1. HP Daily Code 核心逻辑 ====================
  function toWindowsFileTime(d) {
    return (d.getTime() + 11644473600000) * 10000;
  }

  function computeDailyCode() {
    try {
      const num = 2;
      const baseDate = new Date(Date.UTC(2000, 0, 1));
      const now = new Date();
      const todayUTC = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const code = String((toWindowsFileTime(todayUTC) - toWindowsFileTime(baseDate)) * num).slice(3, 7);
      return code && code.length === 4 ? code : '----';
    } catch (e) {
      return '----';
    }
  }

  function updateDailyCodeDisplay(manualClick = false) {
    const box = document.getElementById(CODE_BOX_ID);
    if (!box) return;

    const code = computeDailyCode();
    const valEl = box.querySelector('.syn-code-val');
    if (valEl && valEl.textContent !== code) {
      valEl.textContent = code;
    }

    if (manualClick) {
      if (valEl) valEl.textContent = code;
      box.classList.remove('syn-code-flash');
      void box.offsetWidth;
      box.classList.add('syn-code-flash');

      if (code !== '----') {
        copyToClipboard(code)
          .then(() => showToast(`Daily Code 已刷新并复制：${code}`, 'success'))
          .catch(() => showToast(`Daily Code 已刷新：${code}`, 'success'));
      } else {
        showToast(`Daily Code 已刷新：${code}`, 'warn');
      }
    }
  }

  function watchCodeNode(box) {
    if (codeObserver) codeObserver.disconnect();
    codeObserver = new MutationObserver(() => {
      const valEl = box.querySelector('.syn-code-val');
      if (!valEl || !valEl.textContent || valEl.textContent === '----') {
        updateDailyCodeDisplay(false);
      }
    });
    codeObserver.observe(box, { childList: true, subtree: true, characterData: true });
  }

  // ==================== 2. 布局配置存储与读写 ====================
  function loadStore() {
    try {
      const rawV2 = localStorage.getItem(STORAGE_KEY_V2);
      if (rawV2) {
        const parsed = JSON.parse(rawV2);
        if (parsed && parsed.profiles && Object.keys(parsed.profiles).length > 0) {
          const activeId = parsed.profiles[parsed.activeProfileId]
            ? parsed.activeProfileId
            : Object.keys(parsed.profiles)[0];
          return {
            autoApply: parsed.autoApply !== false,
            activeProfileId: activeId,
            profiles: parsed.profiles
          };
        }
      }

      const rawV1 = localStorage.getItem(LEGACY_KEY_V1);
      if (rawV1) {
        const parsedV1 = JSON.parse(rawV1);
        if (parsedV1 && parsedV1.columns) {
          const migrated = {
            autoApply: parsedV1.autoApply !== false,
            activeProfileId: 'default',
            profiles: {
              default: {
                name: '默认配置',
                pageSize: 0,
                columns: parsedV1.columns
              }
            }
          };
          saveStore(migrated);
          return migrated;
        }
      }
    } catch (e) {
      console.warn('[布局助手] 读取配置失败:', e);
    }
    return null;
  }

  function saveStore(store) {
    localStorage.setItem(STORAGE_KEY_V2, JSON.stringify(store));
  }

  function getActiveProfile(store) {
    if (!store || !store.profiles) return null;
    return store.profiles[store.activeProfileId] || Object.values(store.profiles)[0] || null;
  }

  function isTargetPage() {
    return location.href.includes('SynCallList') || !!document.querySelector('.vxe-table .vxe-table--header');
  }

  function getMainVxeTable() {
    const tables = Array.from(document.querySelectorAll('.vxe-table'));
    for (const t of tables) {
      const text = t.querySelector('.vxe-table--header')?.innerText || '';
      if (text.includes('报修时间') || text.includes('机器编号') || text.includes('操作')) {
        return t;
      }
    }
    return tables[0] || null;
  }

  function getToolbarForTable(tableEl) {
    if (!tableEl) return null;
    let parent = tableEl.parentElement;
    for (let i = 0; i < 4 && parent; i++) {
      const tb = parent.querySelector('.vxe-toolbar .vxe-custom--body');
      if (tb) return tb.closest('.vxe-toolbar');
      parent = parent.parentElement;
    }
    return document.querySelector('.vxe-toolbar');
  }

  function makeColKey(title, group) {
    return group ? `${group}::${title}` : title;
  }

  function readCurrentPageSize() {
    const el = document.querySelector('.ant-pagination-options-size-changer .ant-select-selection-selected-value');
    if (!el) return 0;
    const m = (el.getAttribute('title') || el.innerText || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  }

  function applyPageSize(targetSize) {
    return new Promise((resolve) => {
      if (!targetSize || targetSize <= 0) return resolve(false);
      const current = readCurrentPageSize();
      if (current === targetSize) return resolve(false);

      const changer = document.querySelector('.ant-pagination-options-size-changer');
      const selection = changer?.querySelector('.ant-select-selection');
      if (!selection) return resolve(false);

      const controlsId = selection.getAttribute('aria-controls');
      selection.click();

      setTimeout(() => {
        let dropdown = controlsId ? document.getElementById(controlsId) : null;
        if (!dropdown) {
          dropdown = Array.from(document.querySelectorAll('.ant-select-dropdown'))
            .find((d) => !d.classList.contains('ant-select-dropdown-hidden') && d.innerText.includes('条/页'));
        }
        if (!dropdown) {
          selection.click();
          return resolve(false);
        }

        const items = Array.from(dropdown.querySelectorAll('li.ant-select-dropdown-menu-item'));
        const targetItem = items.find((li) => {
          const m = (li.innerText || '').trim().match(/^(\d+)\s*条\/页/);
          return m && parseInt(m[1], 10) === targetSize;
        });

        if (targetItem) {
          targetItem.click();
          resolve(true);
        } else {
          selection.click();
          resolve(false);
        }
      }, 120);
    });
  }

  function getVueLeafColumns(tableEl) {
    const vm = tableEl?.__vue__;
    if (!vm || typeof vm.getTableColumn !== 'function') return null;
    try {
      const { fullColumn } = vm.getTableColumn();
      if (!Array.isArray(fullColumn) || fullColumn.length === 0) return null;

      return fullColumn
        .filter((c) => c && (c.title || c.type))
        .map((c) => {
          const title = (c.title || c.type || '').trim();
          const parentCol = c.parentId && typeof vm.getColumnById === 'function'
            ? vm.getColumnById(c.parentId)
            : null;
          const group = (parentCol?.title || '').trim();
          const key = makeColKey(title, group);
          const width = parseInt(c.renderWidth || c.width || 100, 10) || 100;
          return {
            key,
            title,
            group,
            visible: c.visible !== false,
            width,
            colObj: c
          };
        });
    } catch (e) {
      console.warn('[布局助手] 读取 Vue fullColumn 失败:', e);
      return null;
    }
  }

  function readCustomOptions(toolbarEl) {
    const body = toolbarEl?.querySelector('.vxe-custom--body');
    if (!body) return [];
    const items = Array.from(body.querySelectorAll('li.vxe-custom--option'));
    const result = [];
    let currentGroup = '';

    for (const li of items) {
      const title = (li.getAttribute('title') || li.innerText || '').trim();
      const isGroup = li.classList.contains('is--group');
      const isLevel1 = li.classList.contains('level--1');
      const isLevel2 = li.classList.contains('level--2');

      if (isGroup) {
        currentGroup = title;
        continue;
      }
      if (isLevel1) {
        currentGroup = '';
      }
      const group = isLevel2 ? currentGroup : '';
      result.push({
        key: makeColKey(title, group),
        title,
        group,
        visible: li.classList.contains('is--checked'),
        el: li
      });
    }
    return result;
  }

  function readDomWidths(tableEl) {
    const widthMap = {};
    const headerTable = tableEl?.querySelector('.vxe-table--header');
    if (!headerTable) return widthMap;

    const cols = Array.from(headerTable.querySelectorAll('colgroup col'));
    const rows = Array.from(headerTable.querySelectorAll('thead tr'));
    if (rows.length === 0) return widthMap;

    const leafHeaders = [];
    if (rows.length === 1) {
      Array.from(rows[0].querySelectorAll('th')).forEach((th, idx) => {
        leafHeaders.push({ title: th.innerText.trim(), group: '', colIdx: idx, th });
      });
    } else {
      const row0 = Array.from(rows[0].querySelectorAll('th'));
      const row1 = Array.from(rows[1].querySelectorAll('th'));
      let r1Ptr = 0;
      let colIdx = 0;
      for (const th of row0) {
        const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
        const rowspan = parseInt(th.getAttribute('rowspan') || '1', 10);
        const title0 = th.innerText.trim();
        if (rowspan >= 2) {
          leafHeaders.push({ title: title0, group: '', colIdx, th });
          colIdx += 1;
        } else {
          for (let k = 0; k < colspan && r1Ptr < row1.length; k++) {
            const subTh = row1[r1Ptr++];
            leafHeaders.push({ title: subTh.innerText.trim(), group: title0, colIdx, th: subTh });
            colIdx += 1;
          }
        }
      }
    }

    for (const h of leafHeaders) {
      const colEl = cols[h.colIdx];
      const w = colEl ? parseInt(colEl.style.width || colEl.offsetWidth || h.th.offsetWidth, 10) : h.th.offsetWidth;
      if (w > 0 && h.title) {
        widthMap[makeColKey(h.title, h.group)] = w;
        if (!widthMap[h.title]) widthMap[h.title] = w;
      }
    }
    return widthMap;
  }

  function collectCurrentColumns(tableEl, toolbarEl) {
    const vueCols = getVueLeafColumns(tableEl);
    const customOpts = readCustomOptions(toolbarEl);
    const domWidths = readDomWidths(tableEl);
    const map = new Map();

    if (vueCols && vueCols.length > 0) {
      for (const vc of vueCols) {
        map.set(vc.key, {
          key: vc.key,
          title: vc.title,
          group: vc.group,
          visible: vc.visible,
          width: domWidths[vc.key] || vc.width || 100
        });
      }
    }

    for (const opt of customOpts) {
      if (!map.has(opt.key)) {
        map.set(opt.key, {
          key: opt.key,
          title: opt.title,
          group: opt.group,
          visible: opt.visible,
          width: domWidths[opt.key] || domWidths[opt.title] || 100
        });
      }
    }

    return Array.from(map.values());
  }

  function captureCurrentLayout(targetProfileId = null) {
    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);
    if (!tableEl) {
      showToast('未检测到 Call列表 表格，请等待页面加载完成', 'warn');
      return null;
    }

    const currentCols = collectCurrentColumns(tableEl, toolbarEl);
    if (currentCols.length === 0) {
      showToast('未读取到表格列信息，请稍后再试', 'warn');
      return null;
    }

    const pageSize = readCurrentPageSize();
    let store = loadStore();
    if (!store) {
      store = {
        autoApply: true,
        activeProfileId: 'default',
        profiles: {
          default: { name: '默认配置', pageSize: pageSize || 0, columns: {} }
        }
      };
    }

    const pid = targetProfileId && store.profiles[targetProfileId]
      ? targetProfileId
      : store.activeProfileId;
    const oldProfile = store.profiles[pid] || { name: '默认配置', pageSize: 0, columns: {} };
    const columns = {};

    for (const col of currentCols) {
      const oldCol = oldProfile.columns?.[col.key];
      columns[col.key] = {
        title: col.title,
        group: col.group,
        visible: col.visible,
        width: col.width || oldCol?.width || 100
      };
    }

    store.profiles[pid] = {
      name: oldProfile.name,
      pageSize: pageSize || oldProfile.pageSize || 0,
      columns
    };
    saveStore(store);
    refreshProfileSelect();
    showToast(`已保存至「${oldProfile.name}」（${currentCols.length} 列${pageSize ? `，${pageSize}条/页` : ''}）`, 'success');
    return store;
  }

  function findTargetConfig(columnsCfg, key, title, group) {
    if (columnsCfg[key]) return columnsCfg[key];
    if (!group && columnsCfg[title]) return columnsCfg[title];
    return null;
  }

  function applyDomWidths(tableEl, columnsCfg) {
    const headerTable = tableEl.querySelector('.vxe-table--header');
    const bodyTable = tableEl.querySelector('.vxe-table--body');
    if (!headerTable) return;

    const rows = Array.from(headerTable.querySelectorAll('thead tr'));
    const leafMap = [];
    if (rows.length === 1) {
      Array.from(rows[0].querySelectorAll('th')).forEach((th, idx) => {
        leafMap.push({ title: th.innerText.trim(), group: '', colIdx: idx });
      });
    } else if (rows.length >= 2) {
      const row0 = Array.from(rows[0].querySelectorAll('th'));
      const row1 = Array.from(rows[1].querySelectorAll('th'));
      let r1Ptr = 0;
      let colIdx = 0;
      for (const th of row0) {
        const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
        const rowspan = parseInt(th.getAttribute('rowspan') || '1', 10);
        const title0 = th.innerText.trim();
        if (rowspan >= 2) {
          leafMap.push({ title: title0, group: '', colIdx });
          colIdx += 1;
        } else {
          for (let k = 0; k < colspan && r1Ptr < row1.length; k++) {
            const subTh = row1[r1Ptr++];
            leafMap.push({ title: subTh.innerText.trim(), group: title0, colIdx });
            colIdx += 1;
          }
        }
      }
    }

    const headerCols = Array.from(headerTable.querySelectorAll('colgroup col'));
    const bodyCols = bodyTable ? Array.from(bodyTable.querySelectorAll('colgroup col')) : [];

    for (const item of leafMap) {
      const key = makeColKey(item.title, item.group);
      const target = findTargetConfig(columnsCfg, key, item.title, item.group);
      if (target && target.width > 0) {
        const px = `${target.width}px`;
        if (headerCols[item.colIdx]) headerCols[item.colIdx].style.width = px;
        if (bodyCols[item.colIdx]) bodyCols[item.colIdx].style.width = px;
      }
    }
  }

  function applyColumnsOnly(tableEl, toolbarEl, profile) {
    const vm = tableEl.__vue__;
    const vueCols = getVueLeafColumns(tableEl);

    if (vm && vueCols && vueCols.length > 0) {
      let changedVis = 0;
      for (const vc of vueCols) {
        const target = findTargetConfig(profile.columns, vc.key, vc.title, vc.group);
        if (!target) continue;

        const shouldShow = !!target.visible;
        if (vc.colObj.visible !== shouldShow) {
          vc.colObj.visible = shouldShow;
          changedVis++;
        }
        if (target.width > 0 && vc.colObj.width !== target.width) {
          vc.colObj.width = target.width;
          vc.colObj.renderWidth = target.width;
        }
      }

      if (typeof vm.refreshColumn === 'function') vm.refreshColumn();
      if (typeof vm.recalculate === 'function') vm.recalculate(true);
      window.dispatchEvent(new Event('resize'));
      return changedVis;
    }

    const options = readCustomOptions(toolbarEl);
    let toggledCount = 0;
    for (const opt of options) {
      const target = findTargetConfig(profile.columns, opt.key, opt.title, opt.group);
      if (!target) continue;
      const shouldShow = !!target.visible;
      if (opt.visible !== shouldShow) {
        opt.el.click();
        toggledCount++;
      }
    }

    setTimeout(() => {
      applyDomWidths(tableEl, profile.columns);
      window.dispatchEvent(new Event('resize'));
    }, toggledCount > 0 ? 180 : 30);

    return toggledCount;
  }

  async function applyLayout(silent = false) {
    const store = loadStore();
    const profile = getActiveProfile(store);
    if (!profile || !profile.columns || Object.keys(profile.columns).length === 0) {
      if (!silent) showToast('尚未保存过布局！请先手动调好一次后点击「保存」', 'warn');
      return;
    }

    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);
    if (!tableEl) {
      if (!silent) showToast('未检测到 Call列表 表格', 'warn');
      return;
    }

    applyColumnsOnly(tableEl, toolbarEl, profile);

    const pageChanged = await applyPageSize(profile.pageSize);
    if (pageChanged) {
      setTimeout(() => {
        const latestTable = getMainVxeTable();
        const latestToolbar = getToolbarForTable(latestTable);
        if (latestTable) applyColumnsOnly(latestTable, latestToolbar, profile);
      }, 600);
    }

    if (!silent) {
      const sizeText = profile.pageSize > 0 ? `，每页 ${profile.pageSize} 条` : '';
      showToast(`已应用「${profile.name}」${sizeText}`, 'success');
    }
  }

  // ==================== 3. 全局样式 ====================
  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      /* 嵌入到「首页 / Call列表」白色标签栏内部右侧 */
      #${BAR_ID} {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 26px;
        margin-left: auto;
        margin-right: 12px;
        align-self: center;
        flex-shrink: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        font-size: 12px;
        user-select: none;
        z-index: 20;
      }

      /* 绝对居中定位到「首页 / Call列表」页签栏行右侧（兼容非 flex 容器） */
      #${BAR_ID}.syn-bar-tab-aligned {
        position: fixed;
        right: 16px;
        z-index: 999;
        margin: 0;
      }

      /* HP Daily Code 精致胶囊 */
      #${CODE_BOX_ID} {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        padding: 0 9px;
        border-radius: 4px;
        background: #f0f5ff;
        border: 1px solid #adc6ff;
        color: #1d39c4;
        cursor: pointer;
        transition: all 0.2s cubic-bezier(0.645, 0.045, 0.355, 1);
      }
      #${CODE_BOX_ID}:hover {
        background: #d6e4ff;
        border-color: #2f54eb;
        box-shadow: 0 1px 3px rgba(47, 84, 235, 0.15);
      }
      #${CODE_BOX_ID} .syn-code-label {
        font-size: 11px;
        font-weight: 500;
        color: #597ef7;
      }
      #${CODE_BOX_ID} .syn-code-val {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.8px;
        color: #10239e;
      }
      @keyframes synCodeFlash {
        0% { background: #2f54eb; border-color: #2f54eb; color: #fff; }
        100% { background: #f0f5ff; border-color: #adc6ff; color: #1d39c4; }
      }
      #${CODE_BOX_ID}.syn-code-flash {
        animation: synCodeFlash 0.35s ease;
      }
      #${CODE_BOX_ID}.syn-code-flash .syn-code-label,
      #${CODE_BOX_ID}.syn-code-flash .syn-code-val {
        color: inherit;
      }

      /* 紧凑分段按钮组（Ant Design Button.Group 风格） */
      #${BAR_ID} .syn-btn-group {
        display: inline-flex;
        align-items: center;
        height: 26px;
      }
      #${BAR_ID} .syn-btn-group select {
        height: 26px;
        border: 1px solid #d9d9d9;
        border-radius: 4px 0 0 4px;
        padding: 0 6px;
        font-size: 12px;
        color: #595959;
        background: #fafafa;
        max-width: 108px;
        cursor: pointer;
        outline: none;
        transition: all 0.2s;
      }
      #${BAR_ID} .syn-btn-group select:hover,
      #${BAR_ID} .syn-btn-group select:focus {
        border-color: #40a9ff;
        background: #fff;
        z-index: 1;
      }
      #${BAR_ID} .syn-btn-group button {
        height: 26px;
        border: 1px solid #d9d9d9;
        margin-left: -1px;
        background: #fff;
        color: #595959;
        border-radius: 0;
        padding: 0 9px;
        cursor: pointer;
        font-size: 12px;
        line-height: 24px;
        white-space: nowrap;
        transition: all 0.2s;
        position: relative;
      }
      #${BAR_ID} .syn-btn-group button:last-child {
        border-radius: 0 4px 4px 0;
        padding: 0 8px;
      }
      #${BAR_ID} .syn-btn-group button:hover {
        border-color: #40a9ff;
        color: #1890ff;
        z-index: 2;
      }
      #${BAR_ID} .syn-btn-group button.primary {
        background: #1890ff;
        border-color: #1890ff;
        color: #fff;
        z-index: 1;
      }
      #${BAR_ID} .syn-btn-group button.primary:hover {
        background: #40a9ff;
        border-color: #40a9ff;
        color: #fff;
        z-index: 2;
      }

      /* 配置弹窗样式 */
      #${MODAL_ID} {
        position: fixed;
        inset: 0;
        z-index: 10000;
        background: rgba(0, 0, 0, 0.45);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #${MODAL_ID} .syn-modal-box {
        width: 600px;
        max-width: 94vw;
        max-height: 85vh;
        background: #fff;
        border-radius: 8px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.2);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        font-size: 13px;
      }
      #${MODAL_ID} .syn-modal-head {
        padding: 12px 16px;
        border-bottom: 1px solid #f0f0f0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-weight: 600;
        font-size: 15px;
      }
      #${MODAL_ID} .syn-profile-bar {
        padding: 10px 16px;
        background: #fafafa;
        border-bottom: 1px solid #f0f0f0;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      #${MODAL_ID} .syn-profile-bar select,
      #${MODAL_ID} .syn-profile-bar button {
        padding: 4px 8px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        background: #fff;
        font-size: 12px;
        cursor: pointer;
      }
      #${MODAL_ID} .syn-profile-bar button:hover {
        border-color: #1890ff;
        color: #1890ff;
      }
      #${MODAL_ID} .syn-modal-body {
        padding: 12px 16px;
        overflow-y: auto;
        flex: 1;
      }
      #${MODAL_ID} table {
        width: 100%;
        border-collapse: collapse;
      }
      #${MODAL_ID} th, #${MODAL_ID} td {
        border-bottom: 1px solid #f0f0f0;
        padding: 6px 8px;
        text-align: left;
      }
      #${MODAL_ID} input[type="number"] {
        width: 80px;
        padding: 3px 6px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
      }
      #${MODAL_ID} .syn-modal-foot {
        padding: 10px 16px;
        border-top: 1px solid #f0f0f0;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      #${MODAL_ID} .syn-modal-foot button {
        padding: 5px 10px;
        border: 1px solid #d9d9d9;
        border-radius: 4px;
        background: #fff;
        cursor: pointer;
        font-size: 12px;
      }

      /* Copy Info 悬浮按钮 */
      #${COPY_BTN_ID} {
        position: fixed;
        z-index: 9999;
        padding: 6px 12px;
        background-color: #FF007F;
        color: #fff;
        border: none;
        border-radius: 4px;
        cursor: pointer;
        box-shadow: 0 2px 8px rgba(0,0,0,0.2);
        font-family: Arial, sans-serif;
        font-size: 13px;
        font-weight: 500;
        user-select: none;
        transition: opacity 0.15s ease, transform 0.15s ease;
      }
      #${COPY_BTN_ID}:hover {
        background-color: #e60072;
        box-shadow: 0 4px 12px rgba(255,0,127,0.35);
      }

      .syn-toast {
        position: fixed;
        top: 12px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 10001;
        padding: 6px 14px;
        border-radius: 4px;
        color: #fff;
        font-size: 12px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      }
      .syn-toast.success { background: #52c41a; }
      .syn-toast.warn { background: #faad14; }
      .syn-toast.error { background: #f5222d; }
    `;
    document.head.appendChild(style);
  }

  function refreshProfileSelect() {
    const sel = document.getElementById('syn-bar-profile-select');
    if (!sel) return;
    const store = loadStore();
    if (!store || !store.profiles) {
      sel.innerHTML = '<option value="">未保存</option>';
      return;
    }
    sel.innerHTML = Object.entries(store.profiles)
      .map(([id, p]) => `<option value="${id}" ${id === store.activeProfileId ? 'selected' : ''}>${p.name}</option>`)
      .join('');
  }

  // ==================== 4. 配置弹窗逻辑 ====================
  function openConfigModal() {
    document.getElementById(MODAL_ID)?.remove();

    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);
    let store = loadStore();

    if (!store) {
      store = captureCurrentLayout();
      if (!store) return;
    }

    let editingId = store.activeProfileId;

    const modal = document.createElement('div');
    modal.id = MODAL_ID;
    document.body.appendChild(modal);

    function ensureProfileColumns(profile) {
      if (!tableEl) return;
      const currentCols = collectCurrentColumns(tableEl, toolbarEl);
      for (const col of currentCols) {
        if (!profile.columns[col.key]) {
          profile.columns[col.key] = {
            title: col.title,
            group: col.group,
            visible: col.visible,
            width: col.width || 100
          };
        }
      }
    }

    function renderModal() {
      const profile = store.profiles[editingId];
      ensureProfileColumns(profile);

      const profileOpts = Object.entries(store.profiles)
        .map(([id, p]) => `<option value="${id}" ${id === editingId ? 'selected' : ''}>${p.name}</option>`)
        .join('');

      const pageSizeOptions = [
        { val: 0, label: '保持当前不修改' },
        { val: 10, label: '10 条/页' },
        { val: 20, label: '20 条/页' },
        { val: 30, label: '30 条/页' },
        { val: 50, label: '50 条/页' },
        { val: 100, label: '100 条/页' }
      ];
      const curSize = profile.pageSize || 0;
      if (curSize > 0 && !pageSizeOptions.some((o) => o.val === curSize)) {
        pageSizeOptions.push({ val: curSize, label: `${curSize} 条/页` });
      }
      const pageSizeOptsHtml = pageSizeOptions
        .map((o) => `<option value="${o.val}" ${o.val === curSize ? 'selected' : ''}>${o.label}</option>`)
        .join('');

      const rowsHtml = Object.entries(profile.columns).map(([key, col]) => `
        <tr data-key="${key.replace(/"/g, '&quot;')}">
          <td><input type="checkbox" class="col-vis" ${col.visible ? 'checked' : ''}></td>
          <td>${col.group ? `<span style="color:#888">${col.group} / </span>` : ''}${col.title}</td>
          <td><input type="number" class="col-width" min="30" max="800" value="${col.width || 100}"> px</td>
        </tr>
      `).join('');

      modal.innerHTML = `
        <div class="syn-modal-box">
          <div class="syn-modal-head">
            <span>Call列表 布局配置</span>
            <label style="font-weight:normal;font-size:12px;cursor:pointer;">
              <input type="checkbox" id="syn-auto-apply" ${store.autoApply ? 'checked' : ''}> 打开页面自动应用当前方案
            </label>
          </div>
          <div class="syn-profile-bar">
            <span>配置方案：</span>
            <select id="syn-modal-profile-select">${profileOpts}</select>
            <button id="syn-new-profile-btn" type="button">+ 新建</button>
            <button id="syn-rename-profile-btn" type="button">重命名</button>
            <button id="syn-del-profile-btn" type="button">删除</button>
            <span style="margin-left:auto;">每页条数：</span>
            <select id="syn-modal-pagesize">${pageSizeOptsHtml}</select>
          </div>
          <div class="syn-modal-body">
            <table>
              <thead>
                <tr><th style="width:50px;">显示</th><th>列名</th><th style="width:120px;">列宽</th></tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div class="syn-modal-foot">
            <div style="display:flex;gap:6px;">
              <button id="syn-export-btn" type="button">导出全部JSON</button>
              <button id="syn-import-btn" type="button">导入JSON</button>
            </div>
            <div style="display:flex;gap:6px;">
              <button id="syn-cancel-btn" type="button">取消</button>
              <button id="syn-save-apply-btn" type="button" style="background:#1890ff;color:#fff;border-color:#1890ff;">保存并应用</button>
            </div>
          </div>
        </div>
      `;

      function syncFormToMemory() {
        store.autoApply = modal.querySelector('#syn-auto-apply').checked;
        const p = store.profiles[editingId];
        p.pageSize = parseInt(modal.querySelector('#syn-modal-pagesize').value, 10) || 0;
        const cols = {};
        modal.querySelectorAll('tbody tr').forEach((tr) => {
          const key = tr.getAttribute('data-key');
          const old = p.columns[key];
          cols[key] = {
            title: old.title,
            group: old.group,
            visible: tr.querySelector('.col-vis').checked,
            width: Math.max(30, parseInt(tr.querySelector('.col-width').value, 10) || 100)
          };
        });
        p.columns = cols;
      }

      modal.querySelector('#syn-modal-profile-select').onchange = (e) => {
        syncFormToMemory();
        editingId = e.target.value;
        renderModal();
      };

      modal.querySelector('#syn-new-profile-btn').onclick = () => {
        syncFormToMemory();
        const name = prompt('请输入新配置名称（例如：外接大屏 / 笔记本）：', `配置 ${Object.keys(store.profiles).length + 1}`);
        if (!name || !name.trim()) return;
        const newId = 'p_' + Date.now();
        const clonedCols = JSON.parse(JSON.stringify(store.profiles[editingId].columns));
        store.profiles[newId] = {
          name: name.trim(),
          pageSize: store.profiles[editingId].pageSize || 0,
          columns: clonedCols
        };
        editingId = newId;
        renderModal();
      };

      modal.querySelector('#syn-rename-profile-btn').onclick = () => {
        const curName = store.profiles[editingId].name;
        const newName = prompt('请输入新的配置名称：', curName);
        if (!newName || !newName.trim()) return;
        store.profiles[editingId].name = newName.trim();
        renderModal();
      };

      modal.querySelector('#syn-del-profile-btn').onclick = () => {
        const keys = Object.keys(store.profiles);
        if (keys.length <= 1) {
          showToast('至少需要保留一套配置方案', 'warn');
          return;
        }
        if (!confirm(`确定删除配置「${store.profiles[editingId].name}」吗？`)) return;
        delete store.profiles[editingId];
        editingId = Object.keys(store.profiles)[0];
        if (!store.profiles[store.activeProfileId]) {
          store.activeProfileId = editingId;
        }
        renderModal();
      };

      modal.querySelector('#syn-cancel-btn').onclick = () => modal.remove();
      modal.onclick = (e) => { if (e.target === modal) modal.remove(); };

      modal.querySelector('#syn-save-apply-btn').onclick = () => {
        syncFormToMemory();
        store.activeProfileId = editingId;
        saveStore(store);
        refreshProfileSelect();
        modal.remove();
        applyLayout(false);
      };

      modal.querySelector('#syn-export-btn').onclick = async () => {
        syncFormToMemory();
        const text = JSON.stringify(store, null, 2);
        try {
          await copyToClipboard(text);
          showToast('全部配置 JSON 已复制到剪贴板', 'success');
        } catch {
          prompt('请复制以下配置 JSON：', text);
        }
      };

      modal.querySelector('#syn-import-btn').onclick = () => {
        const raw = prompt('请粘贴之前导出的配置 JSON：');
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.profiles && Object.keys(parsed.profiles).length > 0) {
            store = parsed;
            editingId = store.profiles[store.activeProfileId]
              ? store.activeProfileId
              : Object.keys(store.profiles)[0];
            saveStore(store);
            refreshProfileSelect();
            renderModal();
            showToast('多配置导入成功！', 'success');
          } else if (parsed && parsed.columns) {
            const newId = 'p_' + Date.now();
            store.profiles[newId] = {
              name: '导入配置',
              pageSize: parsed.pageSize || 0,
              columns: parsed.columns
            };
            editingId = newId;
            store.activeProfileId = newId;
            saveStore(store);
            refreshProfileSelect();
            renderModal();
            showToast('单套配置已导入为新方案！', 'success');
          } else {
            showToast('JSON 格式不正确', 'warn');
          }
        } catch {
          showToast('JSON 解析失败', 'warn');
        }
      };
    }

    renderModal();
  }

  // ==================== 5. 定位到「首页 / Call列表」页签栏 ====================
  function findTopTabBarContainer() {
    const tabBars = Array.from(document.querySelectorAll('.ant-tabs-bar, .tab-layout-tabs, [class*="tabs-bar"], [class*="multi-tab"]'));
    for (const tb of tabBars) {
      const txt = tb.innerText || '';
      const rect = tb.getBoundingClientRect();
      if ((txt.includes('首页') || txt.includes('Call列表')) && rect.height >= 28 && rect.height <= 64 && rect.top >= 30 && rect.top <= 100) {
        return tb;
      }
    }

    const candidates = Array.from(document.querySelectorAll('.ant-tabs-tab, [role="tab"], a, span, div'));
    for (const el of candidates) {
      if (el.children.length > 2) continue;
      const t = (el.innerText || '').trim();
      if (t === 'Call列表' || t === '首页') {
        const rect = el.getBoundingClientRect();
        if (rect.top >= 35 && rect.top <= 95 && rect.height > 15 && rect.height < 55) {
          let p = el.parentElement;
          for (let i = 0; i < 5 && p; i++) {
            const pRect = p.getBoundingClientRect();
            if (pRect.width > 500 && pRect.height >= 28 && pRect.height <= 64) {
              return p;
            }
            p = p.parentElement;
          }
        }
      }
    }
    return null;
  }

  function mountBarToTopTabBar(bar) {
    const tabBar = findTopTabBarContainer();
    if (tabBar) {
      const rect = tabBar.getBoundingClientRect();
      const computedStyle = window.getComputedStyle(tabBar);

      if (computedStyle.display.includes('flex')) {
        bar.classList.remove('syn-bar-tab-aligned');
        bar.style.top = '';
        if (bar.parentElement !== tabBar) {
          tabBar.appendChild(bar);
        }
        return;
      }

      bar.classList.add('syn-bar-tab-aligned');
      const barHeight = 26;
      const centeredTop = Math.round(rect.top + (rect.height - barHeight) / 2);
      bar.style.top = `${centeredTop}px`;
      if (bar.parentElement !== document.body) {
        document.body.appendChild(bar);
      }
      return;
    }

    bar.classList.add('syn-bar-tab-aligned');
    bar.style.top = '45px';
    if (bar.parentElement !== document.body) {
      document.body.appendChild(bar);
    }
  }

  function injectBar() {
    ensureStyles();
    let bar = document.getElementById(BAR_ID);
    if (bar) {
      mountBarToTopTabBar(bar);
      updateDailyCodeDisplay(false);
      return;
    }

    bar = document.createElement('div');
    bar.id = BAR_ID;

    // 1) Daily Code 实时胶囊
    const codeBox = document.createElement('div');
    codeBox.id = CODE_BOX_ID;
    codeBox.title = 'HP Daily Code（UTC日界线）· 点击立即刷新并复制';
    codeBox.innerHTML = `<span class="syn-code-label">Code</span><span class="syn-code-val">${computeDailyCode()}</span>`;
    codeBox.onclick = () => updateDailyCodeDisplay(true);

    // 2) 分段按钮组（下拉方案 + 应用 + 保存 + 配置）
    const btnGroup = document.createElement('div');
    btnGroup.className = 'syn-btn-group';

    const select = document.createElement('select');
    select.id = 'syn-bar-profile-select';
    select.title = '切换屏幕/场景配置方案';
    select.onchange = (e) => {
      const id = e.target.value;
      const store = loadStore();
      if (store && store.profiles[id]) {
        store.activeProfileId = id;
        saveStore(store);
        applyLayout(false);
      }
    };

    const btnApply = document.createElement('button');
    btnApply.className = 'primary';
    btnApply.textContent = '应用';
    btnApply.title = '一键应用当前选中布局方案';
    btnApply.onclick = () => applyLayout(false);

    const btnSave = document.createElement('button');
    btnSave.textContent = '保存';
    btnSave.title = '保存当前页面列宽与显隐到当前方案';
    btnSave.onclick = () => captureCurrentLayout();

    const btnEdit = document.createElement('button');
    btnEdit.textContent = '⚙';
    btnEdit.title = '管理多套配置方案 / 导入导出';
    btnEdit.onclick = () => openConfigModal();

    btnGroup.append(select, btnApply, btnSave, btnEdit);
    bar.append(codeBox, btnGroup);

    mountBarToTopTabBar(bar);
    refreshProfileSelect();
    watchCodeNode(codeBox);
  }

  function removeBar() {
    if (codeObserver) {
      codeObserver.disconnect();
      codeObserver = null;
    }
    document.getElementById(BAR_ID)?.remove();
  }

  // ==================== 6. 工单信息提取（Copy Info）模块 ====================
  let dragState = {
    active: false,
    isDragging: false,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0
  };
  let copyListenersBound = false;

  function getVisibleDescriptionRoots() {
    const containers = Array.from(document.querySelectorAll('.ant-descriptions')).filter(isElementVisible);
    // 若同时存在多层（如后台页面 + 前台弹窗/抽屉），优先取最上层/最后一个可见容器
    if (containers.length > 1) {
      const modalOrDrawer = containers.filter((c) => c.closest('.ant-modal, .ant-drawer'));
      if (modalOrDrawer.length > 0) return modalOrDrawer.reverse();
      return containers.reverse();
    }
    return containers;
  }

  function hasVisibleCallDetail() {
    const labels = Array.from(document.querySelectorAll('.ant-descriptions-item-label'));
    return labels.some(isElementVisible);
  }

  function extractCallId(roots) {
    for (const root of roots) {
      const titleEl = root.querySelector('.ant-descriptions-title');
      if (titleEl && isElementVisible(titleEl)) {
        const match = titleEl.textContent.trim().match(/Call编号\s*(\d+)/);
        if (match?.[1]) return match[1];
      }
    }
    const allTitles = Array.from(document.querySelectorAll('.ant-descriptions-title')).filter(isElementVisible);
    for (const titleEl of allTitles) {
      const match = titleEl.textContent.trim().match(/Call编号\s*(\d+)/);
      if (match?.[1]) return match[1];
    }
    return null;
  }

  function findValue(label, roots) {
    const searchScopes = roots.length > 0 ? [...roots, document] : [document];

    for (const scope of searchScopes) {
      // 方法1: 通过标准 Ant Design Descriptions 表格结构查找
      const headers = Array.from(scope.querySelectorAll('th.ant-descriptions-item-label'));
      for (const header of headers) {
        if (scope === document && !isElementVisible(header)) continue;
        const headerText = header.textContent.replace(/[:：]/g, '').trim();
        if (headerText === label) {
          let nextElement = header.nextElementSibling;
          while (nextElement) {
            if (nextElement.classList.contains('ant-descriptions-item-content')) {
              return nextElement.textContent.trim();
            }
            nextElement = nextElement.nextElementSibling;
          }
        }
      }
    }

    // 方法2: 兜底通过可见文本节点查找
    const fallbackScope = roots[0] || document;
    const allElements = Array.from(fallbackScope.querySelectorAll('*'));
    for (const element of allElements) {
      if (element.children.length > 1) continue;
      if (!isElementVisible(element)) continue;
      const elementText = element.textContent.replace(/[:：]/g, '').trim();
      if (elementText === label) {
        let nextElement = element.nextElementSibling;
        while (nextElement) {
          if (nextElement.classList.contains('ant-descriptions-item-content')) {
            return nextElement.textContent.trim();
          }
          nextElement = nextElement.nextElementSibling;
        }
        const row = element.closest('tr');
        if (row) {
          const contentCell = row.querySelector('td.ant-descriptions-item-content');
          if (contentCell) return contentCell.textContent.trim();
        }
      }
    }

    return '未找到';
  }

  function extractData() {
    const roots = getVisibleDescriptionRoots();
    const customer = findValue('客户名称', roots);
    const machineName = findValue('机器名称', roots);
    const displayName = machineName !== '未找到' ? machineName : customer;

    return {
      callId: extractCallId(roots),
      displayName,
      machineId: findValue('机器编号', roots),
      reporter: findValue('报修人', roots),
      phone: findValue('报修人电话', roots),
      description: findValue('故障描述', roots)
    };
  }

  function formatData(data) {
    let result = '';
    if (data.callId) {
      result += `Call：${data.callId}\n`;
    }
    result += `客户：${data.displayName}
机器：${data.machineId}
报修人：${data.reporter}
电话：${data.phone}
故障：${data.description}`;
    return result;
  }

  function showCopyBtnNotification(btn, message, isError = false) {
    const notification = document.createElement('div');
    notification.textContent = message;
    notification.style.position = 'fixed';
    notification.style.backgroundColor = isError ? '#f5222d' : '#52c41a';
    notification.style.color = 'white';
    notification.style.padding = '5px 10px';
    notification.style.borderRadius = '4px';
    notification.style.zIndex = '10002';
    notification.style.boxShadow = '0 2px 8px rgba(0,0,0,0.15)';
    notification.style.fontFamily = 'Arial, sans-serif';
    notification.style.fontSize = '13px';
    notification.style.whiteSpace = 'nowrap';

    const btnRect = btn.getBoundingClientRect();
    notification.style.bottom = `${window.innerHeight - btnRect.top + 8}px`;
    notification.style.left = `${Math.max(8, btnRect.left + btnRect.width / 2 - 40)}px`;

    document.body.appendChild(notification);
    setTimeout(() => notification.remove(), 2600);
  }

  function applySavedCopyBtnPosition(btn) {
    try {
      const raw = localStorage.getItem(COPY_BTN_POS_KEY);
      if (raw) {
        const pos = JSON.parse(raw);
        if (typeof pos.left === 'number' && typeof pos.top === 'number') {
          const maxLeft = Math.max(0, window.innerWidth - 90);
          const maxTop = Math.max(0, window.innerHeight - 36);
          btn.style.left = `${Math.min(Math.max(0, pos.left), maxLeft)}px`;
          btn.style.top = `${Math.min(Math.max(0, pos.top), maxTop)}px`;
          btn.style.right = 'auto';
          btn.style.bottom = 'auto';
          return;
        }
      }
    } catch (e) {
      // 忽略无效位置数据
    }
    btn.style.bottom = '400px';
    btn.style.right = '200px';
    btn.style.left = 'auto';
    btn.style.top = 'auto';
  }

  function bindGlobalDragListeners() {
    if (copyListenersBound) return;
    copyListenersBound = true;

    document.addEventListener('mousemove', (e) => {
      if (!dragState.active) return;
      const btn = document.getElementById(COPY_BTN_ID);
      if (!btn) return;

      const deltaX = Math.abs(e.clientX - dragState.startX);
      const deltaY = Math.abs(e.clientY - dragState.startY);
      if (deltaX > 5 || deltaY > 5) {
        dragState.isDragging = true;
        const nextLeft = Math.min(Math.max(0, e.clientX - dragState.offsetX), window.innerWidth - btn.offsetWidth);
        const nextTop = Math.min(Math.max(0, e.clientY - dragState.offsetY), window.innerHeight - btn.offsetHeight);
        btn.style.left = `${nextLeft}px`;
        btn.style.top = `${nextTop}px`;
        btn.style.right = 'auto';
        btn.style.bottom = 'auto';
      }
    });

    document.addEventListener('mouseup', () => {
      if (!dragState.active) return;
      const btn = document.getElementById(COPY_BTN_ID);
      if (btn) {
        btn.style.cursor = 'pointer';
        if (dragState.isDragging) {
          const rect = btn.getBoundingClientRect();
          localStorage.setItem(COPY_BTN_POS_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
        }
      }
      dragState.active = false;
      setTimeout(() => {
        dragState.isDragging = false;
      }, 15);
    });
  }

  function injectCopyBtn() {
    ensureStyles();
    bindGlobalDragListeners();

    let btn = document.getElementById(COPY_BTN_ID);
    if (!btn) {
      btn = document.createElement('button');
      btn.id = COPY_BTN_ID;
      btn.type = 'button';
      btn.textContent = 'Copy Info';
      btn.title = '提取并复制当前工单信息（支持拖动位置）';
      applySavedCopyBtnPosition(btn);

      btn.addEventListener('mousedown', (e) => {
        dragState.active = true;
        dragState.isDragging = false;
        dragState.startX = e.clientX;
        dragState.startY = e.clientY;
        const rect = btn.getBoundingClientRect();
        dragState.offsetX = e.clientX - rect.left;
        dragState.offsetY = e.clientY - rect.top;
        btn.style.cursor = 'grabbing';
        e.preventDefault();
      });

      btn.addEventListener('click', async () => {
        if (dragState.isDragging) return;
        try {
          const data = extractData();
          const formattedText = formatData(data);
          await copyToClipboard(formattedText);
          showCopyBtnNotification(btn, 'Copied!');
        } catch (error) {
          showCopyBtnNotification(btn, 'Failed: ' + error.message, true);
        }
      });

      document.body.appendChild(btn);
    }

    if (btn.style.display === 'none') {
      btn.style.display = 'inline-block';
      applySavedCopyBtnPosition(btn);
    }
  }

  function hideCopyBtn() {
    const btn = document.getElementById(COPY_BTN_ID);
    if (btn && btn.style.display !== 'none') {
      btn.style.display = 'none';
    }
  }

  // ==================== 7. 主调度循环与事件监听 ====================
  function tick() {
    if (location.href !== lastRoute) {
      lastRoute = location.href;
      autoAppliedForCurrentTable = false;
    }

    // 模块 A：Call列表（Daily Code + 列布局配置）
    const tableEl = getMainVxeTable();
    const toolbarEl = getToolbarForTable(tableEl);

    if (isTargetPage() && tableEl && toolbarEl) {
      injectBar();
      updateDailyCodeDisplay(false);

      if (!autoAppliedForCurrentTable) {
        const store = loadStore();
        if (store && store.autoApply) {
          autoAppliedForCurrentTable = true;
          setTimeout(() => applyLayout(true), 450);
        } else {
          autoAppliedForCurrentTable = true;
        }
      }
    } else {
      removeBar();
      autoAppliedForCurrentTable = false;
    }

    // 模块 B：工单详情（Copy Info 悬浮按钮，仅在详情可见时显示）
    if (hasVisibleCallDetail()) {
      injectCopyBtn();
    } else {
      hideCopyBtn();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateDailyCodeDisplay(false);
    }
  });

  window.addEventListener('resize', () => {
    const bar = document.getElementById(BAR_ID);
    if (bar) mountBarToTopTabBar(bar);

    const copyBtn = document.getElementById(COPY_BTN_ID);
    if (copyBtn && copyBtn.style.display !== 'none') {
      applySavedCopyBtnPosition(copyBtn);
    }
  });

  setInterval(tick, 800);
})();
