"use strict";

const state = {
  receipts: [],
  activeId: null,
  selectedFiles: [],
  processing: false,
  cameraStream: null,
  apiKey: "",
  consentReceiptId: null,
};

const $ = (selector) => document.querySelector(selector);
const elements = {
  fileInput: $("#fileInput"),
  processButton: $("#processButton"),
  dropZone: $("#dropZone"),
  receiptList: $("#receiptList"),
  receiptCount: $("#receiptCount"),
  queueStatus: $("#queueStatus"),
  reviewEmpty: $("#reviewEmpty"),
  reviewContent: $("#reviewContent"),
  reviewStatus: $("#reviewStatus"),
  image: $("#receiptImage"),
  imageFilename: $("#imageFilename"),
  duplicateWarning: $("#duplicateWarning"),
  itemsEditor: $("#itemsEditor"),
  amountCheck: $("#amountCheck"),
  adjustmentNotice: $("#adjustmentNotice"),
  ocrLines: $("#ocrLines"),
  apiKey: $("#apiKey"),
  geminiConsent: $("#geminiConsent"),
  geminiButton: $("#geminiButton"),
  geminiResult: $("#geminiResult"),
  cameraDialog: $("#cameraDialog"),
  cameraVideo: $("#cameraVideo"),
  cameraMessage: $("#cameraMessage"),
  captureButton: $("#captureButton"),
  zoomDialog: $("#zoomDialog"),
  zoomImage: $("#zoomImage"),
};

function activeReceipt() {
  return state.receipts.find((receipt) => receipt.id === state.activeId) ?? null;
}

function makeElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function formatStatus(status) {
  return {
    pending: "대기",
    processing: "OCR 처리 중",
    ready: "검토 필요",
    failed: "처리 실패",
    reviewed: "검토 완료",
  }[status] ?? status;
}

function updateQueueStatus(message = "") {
  elements.queueStatus.textContent = message;
}

async function checkServer() {
  const badge = $("#serverStatus");
  try {
    const response = await fetch("/api/health");
    if (!response.ok) throw new Error("서버 응답 오류");
    badge.textContent = "로컬 서버 연결됨";
    badge.className = "status-pill";
  } catch {
    badge.textContent = "서버 연결 필요";
    badge.className = "status-pill status-error";
  }
}

function renderList() {
  elements.receiptList.replaceChildren();
  elements.receiptCount.textContent = String(state.receipts.length);
  $("#clearAllButton").disabled = state.receipts.length === 0 || state.processing;

  if (state.receipts.length === 0) {
    elements.receiptList.append(makeElement("p", "empty-state", "사진을 추가하면 여기에 표시됩니다."));
    renderEditor();
    return;
  }

  for (const receipt of state.receipts) {
    const row = makeElement("div", "receipt-row");
    const select = makeElement("button", `receipt-select${receipt.id === state.activeId ? " active" : ""}`);
    select.type = "button";
    select.addEventListener("click", () => {
      state.activeId = receipt.id;
      renderList();
    });
    select.append(makeElement("strong", "", receipt.filename));
    const status = makeElement("span", "receipt-meta", formatStatus(receipt.reviewed ? "reviewed" : receipt.status));
    status.dataset.receiptStatus = receipt.id;
    select.append(status);
    if (receipt.error) select.append(makeElement("span", "receipt-meta", receipt.error));
    if (receipt.inferenceMs != null) {
      select.append(makeElement("span", "receipt-meta", `초기화 ${receipt.initializationMs.toLocaleString()} ms · OCR ${receipt.inferenceMs.toLocaleString()} ms`));
    }
    row.append(select);

    if (receipt.status === "failed") {
      const retry = makeElement("button", "icon-button", "↻");
      retry.type = "button";
      retry.title = "이 영수증 OCR 재시도";
      retry.setAttribute("aria-label", "이 영수증 OCR 재시도");
      retry.addEventListener("click", () => processReceipt(receipt));
      row.append(retry);
    }

    const remove = makeElement("button", "remove-receipt", "×");
    remove.type = "button";
    remove.title = "영수증 제거";
    remove.setAttribute("aria-label", `${receipt.filename} 제거`);
    remove.disabled = state.processing;
    remove.addEventListener("click", () => removeReceipt(receipt.id));
    row.append(remove);
    elements.receiptList.append(row);
  }
  renderEditor();
}

function setBadge(text, className) {
  elements.reviewStatus.textContent = text;
  elements.reviewStatus.className = `status-pill ${className}`;
}

function renderEditor() {
  const receipt = activeReceipt();
  const visible = Boolean(receipt);
  elements.reviewEmpty.hidden = visible;
  elements.reviewContent.hidden = !visible;
  if (!receipt) {
    setBadge("선택된 영수증 없음", "status-muted");
    return;
  }

  if (state.consentReceiptId !== receipt.id) {
    elements.geminiConsent.checked = false;
    state.consentReceiptId = receipt.id;
  }

  if (receipt.status === "failed") {
    setBadge("OCR 처리 실패", "status-error");
  } else if (receipt.reviewed) {
    setBadge("검토 완료", "");
  } else if (receipt.status === "processing") {
    setBadge("OCR 처리 중", "status-warning");
  } else {
    setBadge("사람 확인 필요", "status-warning");
  }

  elements.imageFilename.textContent = receipt.filename;
  elements.image.src = receipt.previewUrl;
  elements.image.style.transform = `rotate(${receipt.rotation}deg)`;
  $("#storeName").value = receipt.fields.store_name ?? "";
  $("#transactionDate").value = receipt.fields.transaction_date ?? "";
  $("#costCategory").value = receipt.fields.cost_category ?? "";
  $("#totalAmount").value = receipt.fields.total_amount ?? "";
  $("#totalConfirmed").checked = Boolean(receipt.fields.total_confirmed);
  $("#reviewedButton").textContent = receipt.reviewed ? "검토 완료 해제" : "검토 완료 표시";
  $("#reviewHint").textContent = receipt.reviewed
    ? "값을 수정하면 검토 완료가 자동으로 해제됩니다."
    : "원본과 값이 맞는지 확인한 뒤 검토 완료로 표시하세요.";
  $("#reviewedButton").disabled = receipt.status === "processing" || receipt.status === "failed" || receipt.checkPending;

  renderItems(receipt);
  renderOCR(receipt);
  renderCheck(receipt);
  renderDuplicateWarning(receipt);
  renderGemini(receipt);
}

function renderItems(receipt) {
  elements.itemsEditor.replaceChildren();
  const heading = makeElement("div", "item-head");
  ["품목명", "수량", "행 금액(원)", "금액 확인", ""].forEach((label) => heading.append(makeElement("span", "", label)));
  elements.itemsEditor.append(heading);

  receipt.fields.items.forEach((item, index) => {
    const row = makeElement("div", "item-row");
    const name = document.createElement("input");
    name.type = "text";
    name.value = item.name ?? "";
    name.placeholder = "품목명";
    name.setAttribute("aria-label", `품목 ${index + 1} 이름`);
    name.addEventListener("input", () => updateItem(receipt, index, "name", name.value));
    const quantity = document.createElement("input");
    quantity.type = "text";
    quantity.value = item.quantity ?? "";
    quantity.placeholder = "수량";
    quantity.setAttribute("aria-label", `품목 ${index + 1} 수량`);
    quantity.addEventListener("input", () => updateItem(receipt, index, "quantity", quantity.value));
    const amount = document.createElement("input");
    amount.type = "number";
    amount.step = "1";
    amount.inputMode = "numeric";
    amount.value = item.amount ?? "";
    amount.placeholder = "금액";
    amount.setAttribute("aria-label", `품목 ${index + 1} 금액`);
    amount.addEventListener("input", () => {
      receipt.fields.items[index].amount_confirmed = false;
      updateItem(receipt, index, "amount", parseWon(amount.value));
    });
    const confirmedLabel = makeElement("label", "item-confirm");
    const confirmed = document.createElement("input");
    confirmed.type = "checkbox";
    confirmed.checked = Boolean(item.amount_confirmed);
    confirmed.setAttribute("aria-label", `품목 ${index + 1} 금액 원본 확인`);
    confirmed.addEventListener("change", () => {
      receipt.fields.items[index].amount_confirmed = confirmed.checked;
      markEdited(receipt);
      scheduleCheck(receipt);
    });
    confirmedLabel.append(confirmed);
    const remove = makeElement("button", "remove-item", "×");
    remove.type = "button";
    remove.title = `품목 ${index + 1} 삭제`;
    remove.addEventListener("click", () => {
      receipt.fields.items.splice(index, 1);
      markEdited(receipt);
      renderEditor();
      scheduleCheck(receipt);
    });
    row.append(name, quantity, amount, confirmedLabel, remove);
    elements.itemsEditor.append(row);
  });
}

function renderOCR(receipt) {
  elements.ocrLines.replaceChildren();
  if (receipt.ocrLines.length === 0) {
    elements.ocrLines.append(makeElement("li", "", "OCR 결과가 없습니다. 다시 시도해 주세요."));
    return;
  }
  receipt.ocrLines.forEach((line) => {
    const item = makeElement("li");
    item.append(document.createTextNode(line.text));
    const score = Number.isFinite(line.score) ? `인식 점수 ${line.score.toFixed(3)}` : "인식 점수 없음";
    const coordinates = line.polygon?.length ? ` · 위치 ${JSON.stringify(line.polygon)}` : "";
    item.append(makeElement("span", "ocr-line-meta", `${score}${coordinates}`));
    elements.ocrLines.append(item);
  });
}

function renderCheck(receipt) {
  const check = receipt.check;
  elements.amountCheck.className = "notice";
  $("#reviewedButton").disabled = receipt.status === "processing"
    || receipt.status === "failed"
    || receipt.checkPending
    || !check;
  if (receipt.checkPending) {
    elements.amountCheck.textContent = "수정한 금액을 서버에서 확인하고 있습니다.";
    return;
  }
  if (receipt.checkError) {
    elements.amountCheck.classList.add("notice-error");
    elements.amountCheck.textContent = receipt.checkError;
    return;
  }
  if (!check) {
    elements.amountCheck.textContent = "금액을 입력하거나 수정하면 서버에서 합계를 확인합니다.";
    return;
  }
  if (check.status === "verified") elements.amountCheck.classList.add("notice-success");
  if (check.status === "mismatch" || check.status === "needs_review") elements.amountCheck.classList.add("notice-warning");
  const sum = check.item_sum == null ? "" : ` 품목 합 ${check.item_sum.toLocaleString()}원.`;
  elements.amountCheck.textContent = `${check.explanation}${sum}`;
}

function renderDuplicateWarning(receipt) {
  const possibleDuplicate = state.receipts.find((other) =>
    other.id !== receipt.id
    && receipt.fields.store_name.trim()
    && receipt.fields.transaction_date
    && receipt.fields.total_amount != null
    && other.fields.store_name.trim().toLocaleLowerCase() === receipt.fields.store_name.trim().toLocaleLowerCase()
    && other.fields.transaction_date === receipt.fields.transaction_date
    && other.fields.total_amount === receipt.fields.total_amount);
  elements.duplicateWarning.hidden = !possibleDuplicate;
  elements.duplicateWarning.textContent = possibleDuplicate
    ? `중복 가능성: “${possibleDuplicate.filename}”과 상호·날짜·합계가 같습니다. 자동으로 삭제하거나 병합하지 않았습니다.`
    : "";
  elements.adjustmentNotice.hidden = receipt.fields.adjustment_notes.length === 0;
  elements.adjustmentNotice.textContent = receipt.fields.adjustment_notes.length
    ? `할인·반품·세금 등 확인이 필요한 OCR 표기: ${receipt.fields.adjustment_notes.join(" / ")}. 금액은 임의 보정하지 않습니다.`
    : "";
}

function renderGemini(receipt) {
  elements.geminiResult.replaceChildren();
  const enabled = Boolean(
    state.apiKey.trim()
    && elements.geminiConsent.checked
    && receipt.status === "ready"
    && receipt.check
    && !receipt.checkPending
    && !receipt.checkError
    && !receipt.geminiLoading
  );
  elements.geminiButton.disabled = !enabled;
  if (receipt.geminiError) {
    elements.geminiResult.append(makeElement("div", "notice notice-error", receipt.geminiError));
  }
  if (!receipt.gemini) return;

  receipt.gemini.findings.forEach((finding) => {
    const box = makeElement("div", "proposal-card");
    box.append(
      makeElement("p", "proposal-title", `확인 항목 · ${finding.field}`),
      makeElement("p", "", finding.observation),
      makeElement("p", "muted", "사람의 확인이 필요합니다."),
    );
    elements.geminiResult.append(box);
  });
  receipt.gemini.proposals.forEach((proposal) => {
    const box = makeElement("div", "proposal-card");
    box.append(
      makeElement("p", "proposal-title", `수정 제안 · ${proposal.field}`),
      makeElement("p", "", `OCR 원문: ${proposal.ocr_value || "없음"}`),
      makeElement("p", "", `Gemini 제안: ${proposal.suggested_value || "확인할 수 없음"}`),
      makeElement("p", "", `이유: ${proposal.reason}`),
      makeElement("p", "muted", `원본에서 확인할 부분: ${proposal.image_evidence || "제시되지 않음"}`),
    );
    if (proposal.suggested_value) {
      const apply = makeElement("button", "button button-small button-secondary", "이 제안 적용");
      apply.type = "button";
      apply.addEventListener("click", () => applyProposal(receipt, proposal));
      box.append(apply);
    }
    elements.geminiResult.append(box);
  });
}

function parseWon(value) {
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function markEdited(receipt, preserveGemini = false) {
  receipt.reviewed = false;
  receipt.revision = (receipt.revision ?? 0) + 1;
  if (!preserveGemini) receipt.gemini = null;
  receipt.geminiError = "";
  receipt.check = null;
  receipt.checkPending = true;
  receipt.checkError = "";
  const status = document.querySelector(`[data-receipt-status="${CSS.escape(receipt.id)}"]`);
  if (status) status.textContent = formatStatus(receipt.status);
  if (activeReceipt()?.id === receipt.id) {
    setBadge("사람 확인 필요", "status-warning");
    $("#reviewedButton").textContent = "검토 완료 표시";
    $("#reviewHint").textContent = "원본과 값이 맞는지 확인한 뒤 검토 완료로 표시하세요.";
    renderCheck(receipt);
    renderDuplicateWarning(receipt);
    renderGemini(receipt);
  }
}

function updateItem(receipt, index, property, value) {
  receipt.fields.items[index][property] = value;
  if (property === "quantity") receipt.fields.items[index].amount_confirmed = false;
  markEdited(receipt);
  scheduleCheck(receipt);
}

function bindField(selector, key, convert = (value) => value) {
  $(selector).addEventListener("input", (event) => {
    const receipt = activeReceipt();
    if (!receipt) return;
    receipt.fields[key] = convert(event.target.value);
    if (key === "total_amount") receipt.fields.total_confirmed = false;
    markEdited(receipt);
    scheduleCheck(receipt);
  });
}

$("#totalConfirmed").addEventListener("change", (event) => {
  const receipt = activeReceipt();
  if (!receipt) return;
  receipt.fields.total_confirmed = event.target.checked;
  markEdited(receipt);
  scheduleCheck(receipt);
});

function scheduleCheck(receipt) {
  clearTimeout(receipt.checkTimer);
  const requestRevision = receipt.revision ?? 0;
  receipt.checkTimer = setTimeout(async () => {
    try {
      const response = await fetch("/api/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(receipt.fields),
      });
      if (!response.ok) throw new Error("금액 검산에 실패했습니다.");
      if ((receipt.revision ?? 0) !== requestRevision) return;
      receipt.check = await response.json();
      receipt.checkPending = false;
      receipt.checkError = "";
      if (activeReceipt()?.id === receipt.id) renderCheck(receipt);
      if (activeReceipt()?.id === receipt.id) renderGemini(receipt);
    } catch (error) {
      if ((receipt.revision ?? 0) === requestRevision) {
        receipt.checkPending = false;
        receipt.checkError = error.message;
        if (activeReceipt()?.id === receipt.id) {
          renderCheck(receipt);
          renderGemini(receipt);
        }
      }
    }
  }, 250);
}

function applyProposal(receipt, proposal) {
  const field = proposal.field.trim();
  const value = proposal.suggested_value.trim();
  if (field === "store_name") receipt.fields.store_name = value;
  else if (field === "transaction_date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) receipt.fields.transaction_date = value;
  else if (field === "total_amount" && /^-?\d+$/.test(value)) {
    receipt.fields.total_amount = parseWon(value);
    receipt.fields.total_confirmed = false;
  }
  else {
    const match = /^items\[(\d+)\]\.(name|amount|quantity)$/.exec(field);
    if (!match) {
      receipt.geminiError = "이 제안 필드는 지원되지 않습니다. 값을 직접 수정하세요.";
      renderEditor();
      return;
    }
    const index = Number(match[1]);
    if (!receipt.fields.items[index]) return;
    if (match[2] === "amount") {
      if (!/^-?\d+$/.test(value)) return;
      receipt.fields.items[index].amount = parseWon(value);
      receipt.fields.items[index].amount_confirmed = false;
    } else {
      receipt.fields.items[index][match[2]] = value;
    }
  }
  if (receipt.gemini) {
    receipt.gemini.proposals = receipt.gemini.proposals.filter((entry) => entry !== proposal);
  }
  markEdited(receipt, true);
  renderEditor();
  scheduleCheck(receipt);
}

function validateFiles(files) {
  const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);
  return files.filter((file) => {
    if (!allowed.has(file.type)) {
      updateQueueStatus(`${file.name}: JPEG, PNG, WEBP만 선택할 수 있습니다.`);
      return false;
    }
    if (file.size > 12 * 1024 * 1024) {
      updateQueueStatus(`${file.name}: 파일당 12MB 이하만 업로드할 수 있습니다.`);
      return false;
    }
    return true;
  });
}

function addFiles(files) {
  const accepted = validateFiles(files);
  state.selectedFiles.push(...accepted);
  elements.processButton.disabled = state.selectedFiles.length === 0 || state.processing;
  updateQueueStatus(state.selectedFiles.length ? `${state.selectedFiles.length}개 파일을 처리 대기 중입니다.` : "");
}

async function processReceipt(receipt) {
  if (state.processing || !receipt) return;
  state.processing = true;
  receipt.status = "processing";
  receipt.error = "";
  renderList();
  try {
    const form = new FormData();
    form.append("file", receipt.file, receipt.filename);
    const response = await fetch("/api/ocr", { method: "POST", body: form });
    const body = await response.json();
    if (!response.ok) throw new Error(body.detail || "OCR 요청에 실패했습니다.");
    receipt.id = body.id;
    receipt.ocrLines = body.ocr_lines;
    receipt.fields = body.fields;
    receipt.check = body.check;
    receipt.initializationMs = body.initialization_ms;
    receipt.inferenceMs = body.inference_ms;
    receipt.status = "ready";
    receipt.reviewed = false;
    receipt.error = "";
    state.activeId = receipt.id;
  } catch (error) {
    receipt.status = "failed";
    receipt.error = error.message;
    updateQueueStatus(`${receipt.filename}: ${error.message}`);
  } finally {
    state.processing = false;
    renderList();
  }
}

async function processQueue() {
  if (state.processing || state.selectedFiles.length === 0) return;
  const files = state.selectedFiles.splice(0);
  elements.processButton.disabled = true;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const receipt = {
      id: crypto.randomUUID(),
      filename: file.name,
      file,
      previewUrl: URL.createObjectURL(file),
      rotation: 0,
      status: "pending",
      error: "",
      reviewed: false,
      ocrLines: [],
      fields: {
        store_name: "",
        transaction_date: "",
        cost_category: "",
        items: [],
        total_amount: null,
        total_confirmed: false,
        adjustment_notes: [],
      },
      check: null,
      gemini: null,
      geminiError: "",
      revision: 0,
      initializationMs: 0,
      inferenceMs: null,
    };
    state.receipts.push(receipt);
    state.activeId = receipt.id;
    updateQueueStatus(`${index + 1}/${files.length} 처리 중: ${file.name}`);
    renderList();
    await processReceipt(receipt);
  }
  elements.processButton.disabled = state.selectedFiles.length === 0;
  updateQueueStatus(`${files.length}개 파일 처리가 끝났습니다. 실패한 영수증은 목록에서 재시도할 수 있습니다.`);
}

function removeReceipt(id) {
  const receipt = state.receipts.find((entry) => entry.id === id);
  if (receipt) URL.revokeObjectURL(receipt.previewUrl);
  state.receipts = state.receipts.filter((entry) => entry.id !== id);
  if (state.activeId === id) state.activeId = state.receipts[0]?.id ?? null;
  renderList();
}

function exportPayload() {
  return {
    receipts: state.receipts.map((receipt) => ({
      reviewed: receipt.reviewed,
      filename: receipt.filename,
      fields: receipt.fields,
      check: receipt.check,
    })),
    month: $("#monthFilter").value,
    cost_category: $("#categoryFilter").value.trim(),
  };
}

async function downloadFile(endpoint, filename) {
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(exportPayload()),
    });
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.detail || "파일을 만들지 못했습니다.");
    }
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    updateQueueStatus(error.message);
  }
}

async function showAggregate() {
  const output = $("#aggregateResult");
  output.replaceChildren();
  try {
    const response = await fetch("/api/aggregate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(exportPayload()),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || "집계에 실패했습니다.");
    output.append(makeElement("p", "muted", `검토 완료 ${result.reviewed_count}건 중 합계가 입력된 건을 집계했습니다.`));
    if (result.groups.length === 0) {
      output.append(makeElement("p", "empty-state", "조건에 맞는 합계가 없습니다."));
      return;
    }
    const table = makeElement("table", "aggregate-table");
    const head = document.createElement("thead");
    const headRow = document.createElement("tr");
    ["월", "비용 구분", "건수", "합계(원)"].forEach((text) => headRow.append(makeElement("th", "", text)));
    head.append(headRow);
    const body = document.createElement("tbody");
    result.groups.forEach((group) => {
      const row = document.createElement("tr");
      [group.month || "날짜 없음", group.cost_category, group.count, `${group.total_amount.toLocaleString()}원`]
        .forEach((value) => row.append(makeElement("td", "", String(value))));
      body.append(row);
    });
    table.append(head, body);
    output.append(table);
  } catch (error) {
    output.append(makeElement("div", "notice notice-error", error.message));
  }
}

async function runGemini() {
  const receipt = activeReceipt();
  if (!receipt || !state.apiKey.trim() || !elements.geminiConsent.checked || receipt.status !== "ready") return;
  const requestRevision = receipt.revision ?? 0;
  elements.geminiButton.disabled = true;
  elements.geminiButton.textContent = "Gemini 대조 중…";
  receipt.geminiLoading = true;
  receipt.geminiError = "";
  renderGemini(receipt);
  try {
    const form = new FormData();
    form.append("file", receipt.file, receipt.filename);
    form.append("ocr_json", JSON.stringify(receipt.ocrLines));
    form.append("fields_json", JSON.stringify(receipt.fields));
    form.append("checks_json", JSON.stringify(receipt.check));
    form.append("consent", "yes");
    const response = await fetch("/api/gemini", {
      method: "POST",
      headers: { "X-Gemini-Api-Key": state.apiKey },
      body: form,
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.detail || "Gemini 검증에 실패했습니다.");
    if ((receipt.revision ?? 0) === requestRevision) {
      receipt.gemini = body;
      receipt.geminiError = "";
    } else {
      receipt.gemini = null;
      receipt.geminiError = "요청 중 값이 수정되어 이전 값에 대한 제안을 표시하지 않았습니다. 다시 대조하세요.";
    }
  } catch (error) {
    receipt.geminiError = error.message;
  } finally {
    receipt.geminiLoading = false;
    elements.geminiButton.textContent = "Gemini로 대조·검증";
    if (activeReceipt()?.id === receipt.id) renderGemini(receipt);
  }
}

function stopCamera() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((track) => track.stop());
    state.cameraStream = null;
  }
  elements.cameraVideo.srcObject = null;
  elements.captureButton.disabled = true;
  $("#cameraOpen").disabled = false;
}

async function openCamera() {
  $("#cameraOpen").disabled = true;
  elements.cameraDialog.hidden = false;
  elements.cameraMessage.textContent = "카메라를 준비하고 있습니다.";
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("이 브라우저는 카메라 기능을 지원하지 않습니다.");
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    if (elements.cameraDialog.hidden) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.cameraStream = stream;
    elements.cameraVideo.srcObject = state.cameraStream;
    await elements.cameraVideo.play();
    elements.captureButton.disabled = false;
    elements.cameraMessage.textContent = "영수증 전체가 화면에 보이도록 맞춘 뒤 촬영하세요.";
  } catch (error) {
    stopCamera();
    elements.cameraMessage.textContent = `카메라를 열지 못했습니다: ${error.message}`;
  }
}

async function capturePhoto() {
  if (!state.cameraStream || !elements.cameraVideo.videoWidth) return;
  elements.captureButton.disabled = true;
  const canvas = document.createElement("canvas");
  canvas.width = elements.cameraVideo.videoWidth;
  canvas.height = elements.cameraVideo.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    elements.cameraMessage.textContent = "사진을 만들지 못했습니다. 다시 시도하세요.";
    return;
  }
  context.drawImage(elements.cameraVideo, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) {
    elements.cameraMessage.textContent = "사진을 만들지 못했습니다. 다시 시도하세요.";
    return;
  }
  const file = new File([blob], `receipt-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`, { type: "image/jpeg" });
  stopCamera();
  elements.cameraDialog.hidden = true;
  addFiles([file]);
}

bindField("#storeName", "store_name");
bindField("#transactionDate", "transaction_date");
bindField("#costCategory", "cost_category");
bindField("#totalAmount", "total_amount", parseWon);

$("#addItemButton").addEventListener("click", () => {
  const receipt = activeReceipt();
  if (!receipt) return;
  receipt.fields.items.push({ name: "", quantity: "", amount: null, ocr_line_ids: [] });
  markEdited(receipt);
  renderEditor();
});
$("#reviewedButton").addEventListener("click", () => {
  const receipt = activeReceipt();
  if (!receipt || receipt.status !== "ready") return;
  receipt.reviewed = !receipt.reviewed;
  if (receipt.reviewed) receipt.status = "ready";
  renderList();
});
$("#rotateButton").addEventListener("click", () => {
  const receipt = activeReceipt();
  if (!receipt) return;
  receipt.rotation = (receipt.rotation + 90) % 360;
  renderEditor();
});
$("#zoomButton").addEventListener("click", () => {
  const receipt = activeReceipt();
  if (!receipt) return;
  elements.zoomImage.src = receipt.previewUrl;
  elements.zoomImage.style.transform = `rotate(${receipt.rotation}deg)`;
  elements.zoomDialog.hidden = false;
});
$("#previewButton").addEventListener("click", () => $("#zoomButton").click());
$("#zoomClose").addEventListener("click", () => { elements.zoomDialog.hidden = true; });
$("#zoomDialog").addEventListener("click", (event) => {
  if (event.target === elements.zoomDialog) elements.zoomDialog.hidden = true;
});
$("#clearAllButton").addEventListener("click", () => {
  state.receipts.forEach((receipt) => URL.revokeObjectURL(receipt.previewUrl));
  state.receipts = [];
  state.activeId = null;
  state.selectedFiles = [];
  renderList();
  updateQueueStatus("작업 목록을 비웠습니다.");
});
elements.fileInput.addEventListener("change", () => {
  addFiles(Array.from(elements.fileInput.files ?? []));
  elements.fileInput.value = "";
});
elements.processButton.addEventListener("click", processQueue);
elements.dropZone.addEventListener("dragover", (event) => { event.preventDefault(); elements.dropZone.classList.add("dragging"); });
elements.dropZone.addEventListener("dragleave", () => elements.dropZone.classList.remove("dragging"));
elements.dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  elements.dropZone.classList.remove("dragging");
  addFiles(Array.from(event.dataTransfer.files));
});
$("#cameraOpen").addEventListener("click", openCamera);
$("#cameraClose").addEventListener("click", () => {
  stopCamera();
  elements.cameraDialog.hidden = true;
});
$("#captureButton").addEventListener("click", capturePhoto);
elements.cameraDialog.addEventListener("click", (event) => {
  if (event.target === elements.cameraDialog) {
    stopCamera();
    elements.cameraDialog.hidden = true;
  }
});
$("#showKey").addEventListener("change", (event) => {
  elements.apiKey.type = event.target.checked ? "text" : "password";
});
elements.apiKey.addEventListener("input", () => {
  state.apiKey = elements.apiKey.value;
  renderGemini(activeReceipt() ?? { status: "none", gemini: null, geminiError: "" });
});
$("#clearKeyButton").addEventListener("click", () => {
  state.apiKey = "";
  elements.apiKey.value = "";
  $("#showKey").checked = false;
  elements.apiKey.type = "password";
  renderGemini(activeReceipt() ?? { status: "none", gemini: null, geminiError: "" });
});
elements.geminiConsent.addEventListener("change", () => renderGemini(activeReceipt() ?? { status: "none", gemini: null, geminiError: "" }));
elements.geminiButton.addEventListener("click", runGemini);
$("#aggregateButton").addEventListener("click", showAggregate);
$("#csvButton").addEventListener("click", () => downloadFile("/api/export/csv", "receipts.csv"));
$("#wordButton").addEventListener("click", () => downloadFile("/api/export/docx", "expense-report.docx"));
window.addEventListener("beforeunload", stopCamera);

renderList();
checkServer();
