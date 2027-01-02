import type { Locator, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strToU8, zipSync } from 'fflate';
import * as XLSX from 'xlsx';
import { test, expect } from '../fixtures/test-base';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('opentu-canvas-resources-2026-10-seen', 'true');
    localStorage.setItem(
      'opentu:announcement-dismissed:muse-video-2-0',
      'true'
    );
  });
  await page.goto('/');
});

async function openTool(page: Page, name: string) {
  await page.getByRole('button', { name: '打开工具箱', exact: true }).click();
  await page.getByText(name, { exact: true }).click();
}

// Observe the real autosave without racing its debounce or mutating application state.
async function savedNote(page: Page, title: string) {
  return page.evaluate(async (noteTitle) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('aitu-knowledge-base');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = db.transaction(['notes', 'noteContents'], 'readonly');
      const request = transaction.objectStore('notes').getAll();
      return await new Promise<string | null>((resolve, reject) => {
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const note = request.result.find((item) => item.title === noteTitle);
          if (!note) return resolve(null);
          const content = transaction.objectStore('noteContents').get(note.id);
          content.onsuccess = () => resolve(content.result?.content ?? '');
          content.onerror = () => reject(content.error);
        };
      });
    } finally {
      db.close();
    }
  }, title);
}

async function newNote(page: Page, title: string) {
  await openTool(page, '知识库');
  const directory = page
    .locator('.kb-tree__dir-row')
    .filter({ hasText: '笔记' })
    .first();
  await directory.hover();
  await directory.locator('.kb-tree__dir-actions button').first().click();
  await expect(page.getByPlaceholder('笔记标题')).toHaveValue('新笔记');
  await page.getByPlaceholder('笔记标题').fill(title);
  await expect.poll(() => savedNote(page, title)).toBe('');
}

async function reopenNote(page: Page, title: string) {
  await page.reload();
  await openTool(page, '知识库');
  await page.getByText(title, { exact: true }).click();
  await expect(page.getByPlaceholder('笔记标题')).toHaveValue(title);
}

// Dispatch browser ClipboardEvents to exercise ProseMirror's paste parser. This
// deliberately does not claim coverage of OS clipboard permissions or shortcuts.
async function paste(editor: Locator, text: string, html?: string) {
  await editor.evaluate(
    (element, values) => {
      const clipboardData = new DataTransfer();
      const event = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData,
      });
      // Firefox creates its own event clipboard instead of retaining the input.
      event.clipboardData!.setData('text/plain', values.text);
      if (values.html) event.clipboardData!.setData('text/html', values.html);
      element.dispatchEvent(event);
    },
    { text, html }
  );
}

test('knowledge note plain/rich paste, undo, autosave and reopen', async ({
  page,
}) => {
  const title = 'Dependency paste regression';
  await newNote(page, title);
  const editor = page.locator('.kb-note-markdown .ProseMirror');
  await editor.click();
  await paste(editor, 'plain clipboard text');
  await expect(editor).toContainText('plain clipboard text');
  await expect
    .poll(() => savedNote(page, title))
    .toContain('plain clipboard text');
  await editor.press('End');
  await editor.press('Enter');
  await paste(
    editor,
    'Rich clipboard text',
    '<p><strong>Rich clipboard text</strong></p>'
  );
  await expect(editor.locator('strong')).toHaveText('Rich clipboard text');
  await expect
    .poll(() => savedNote(page, title))
    .toContain('**Rich clipboard text**');
  await editor.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('Rich clipboard text');
  await expect(editor).toContainText('plain clipboard text');
  await paste(
    editor,
    'Rich clipboard text',
    '<p><strong>Rich clipboard text</strong></p>'
  );
  await expect
    .poll(() => savedNote(page, title))
    .toContain('**Rich clipboard text**');
  await reopenNote(page, title);
  await expect(editor).toContainText('plain clipboard text');
  await expect(editor.locator('strong')).toHaveText('Rich clipboard text');
});

test('knowledge Markdown table and formula survive rich edit and reopen', async ({
  page,
}) => {
  const title = 'Dependency table formula regression';
  await newNote(page, title);
  const modeButtons = page.locator(
    '.kb-note-markdown .collimind-markdown-editor-mode-switch button'
  );
  await modeButtons.nth(1).click();
  await page
    .locator('.collimind-markdown-editor-source')
    .fill(
      '| Item | Value |\n| --- | --- |\n| Alpha | 7 |\n\n$$\nx^2 + y^2 = z^2\n$$\n'
    );
  await expect.poll(() => savedNote(page, title)).toContain('x^2 + y^2 = z^2');
  await modeButtons.first().click();
  const editor = page.locator('.kb-note-markdown .ProseMirror');
  await expect(editor.locator('table.children')).toContainText('Alpha');
  await expect(editor.locator('.katex').first()).toBeVisible();
  const cell = editor.getByRole('cell', { name: 'Alpha', exact: true });
  await cell.click({ clickCount: 3 });
  await page.keyboard.insertText('Edited Alpha');
  await expect(
    editor.getByRole('cell', { name: 'Edited Alpha', exact: true })
  ).toBeVisible();
  await expect.poll(() => savedNote(page, title)).toContain('Edited Alpha');
  await reopenNote(page, title);
  await expect(editor.locator('table.children')).toContainText('Edited Alpha');
  await expect(editor.locator('.katex').first()).toBeVisible();
  await modeButtons.nth(1).click();
  await expect(page.locator('.collimind-markdown-editor-source')).toHaveValue(
    /x\^2 \+ y\^2 = z\^2/
  );
});

const pixel =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

// Hand-authored OOXML keeps import coverage independent from SheetJS's writer.
function importWorkbook() {
  const files: Record<string, Uint8Array> = {};
  const xml = (name: string, value: string) => {
    files[name] = strToU8(value);
  };
  xml(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
  );
  xml(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="root" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
  );
  xml(
    'xl/workbook.xml',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Regression" sheetId="1" r:id="sheet"/></sheets></workbook>'
  );
  xml(
    'xl/_rels/workbook.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="sheet" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
  );
  const stringCell = (address: string, text: string) =>
    `<c r="${address}" t="inlineStr"><is><t>${text}</t></is></c>`;
  xml(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:D4"/><sheetData><row r="1">${stringCell(
      'A1',
      '提示词'
    )}${stringCell('B1', '数量')}${stringCell('C1', '参考图1')}${stringCell(
      'D1',
      '参考图2'
    )}</row><row r="2">${stringCell(
      'A2',
      'First imported prompt'
    )}<c r="B2"><v>2</v></c>${stringCell(
      'D2',
      `data:image/png;base64,${pixel}`
    )}</row><row r="4">${stringCell(
      'A4',
      'After blank row'
    )}<c r="B4"><v>3</v></c></row></sheetData><drawing r:id="drawing"/></worksheet>`
  );
  xml(
    'xl/worksheets/_rels/sheet1.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="drawing" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  );
  xml(
    'xl/drawings/drawing1.xml',
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>2</xdr:col><xdr:row>3</xdr:row></xdr:from><xdr:pic><xdr:blipFill><a:blip r:embed="image"/></xdr:blipFill></xdr:pic></xdr:oneCellAnchor></xdr:wsDr>'
  );
  xml(
    'xl/drawings/_rels/drawing1.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="image" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/pixel.png"/></Relationships>'
  );
  files['xl/media/pixel.png'] = Buffer.from(pixel, 'base64');
  return Buffer.from(zipSync(files));
}

test('Excel import preserves blank row mapping, counts and embedded reference images', async ({
  page,
}) => {
  await openTool(page, '批量出图工具');
  await page
    .locator(
      '.batch-image-generation input[type=file][accept=".xlsx,.xls,.csv"]'
    )
    .setInputFiles({
      name: 'dependency-regression.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: importWorkbook(),
    });
  await expect(
    page.getByText('已导入 2 行数据', { exact: true })
  ).toBeVisible();
  for (const [prompt, count] of [
    ['First imported prompt', '2'],
    ['After blank row', '3'],
  ]) {
    const row = page
      .locator('.excel-table tr[data-row-index]')
      .filter({ hasText: prompt });
    await expect(row.locator('.cell-prompt')).toHaveText(prompt);
    await expect(row.locator('.cell-count')).toHaveText(count);
    const image = row.locator('.cell-images img');
    await expect(image).toHaveCount(1);
    await expect(image).toHaveAttribute(
      'src',
      `data:image/png;base64,${pixel}`
    );
    await expect
      .poll(() =>
        image.evaluate(
          (img: HTMLImageElement) => img.complete && img.naturalWidth === 1
        )
      )
      .toBe(true);
  }
});

test('Excel template downloads with expected headers and imports through the UI', async ({
  page,
}, testInfo) => {
  await openTool(page, '批量出图工具');
  const downloading = page.waitForEvent('download');
  await page
    .getByRole('button', { name: '下载 Excel 模板', exact: true })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('batch-image-template.xlsx');
  const path = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const workbook = XLSX.read(await readFile(path), { type: 'buffer' });
  expect(workbook.SheetNames).toEqual(['批量出图模板', '填写说明']);
  const rows = XLSX.utils.sheet_to_json<string[]>(
    workbook.Sheets['批量出图模板'],
    { header: 1 }
  );
  expect(rows[0]).toEqual([
    '提示词',
    '参数',
    '参考图1',
    '参考图2',
    '参考图3',
    '数量',
  ]);
  const samplePrompts = rows
    .slice(1)
    .map((row) => row[0])
    .filter(Boolean);
  const populatedRows = XLSX.utils.sheet_to_json(
    workbook.Sheets['批量出图模板']
  ).length;
  expect(samplePrompts.length).toBeGreaterThan(0);
  await page
    .locator(
      '.batch-image-generation input[type=file][accept=".xlsx,.xls,.csv"]'
    )
    .setInputFiles(path);
  await expect(
    page.getByText(`已导入 ${populatedRows} 行数据`, { exact: true })
  ).toBeVisible();
  for (const prompt of samplePrompts) {
    await expect(
      page.locator('.excel-table .cell-prompt').filter({ hasText: prompt })
    ).toHaveCount(1);
  }
});
