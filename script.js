// Set these to the contract address and network for your deployment.
const CONTRACT_ADDRESS = "0xa145a70d8e260add6f34184736b2cc9066eed9d5";
const CHAIN_ID = 11155111n;
const NETWORK_NAME = "Sepolia";
const EXPLORER_URL = "https://sepolia.etherscan.io";

const ABI = [
  "function ROLL_NUMBER() view returns (uint256)",
  "function admin() view returns (address)",
  "function DEPOSIT() view returns (uint256)",
  "function LOAN_PERIOD() view returns (uint256)",
  "function itemCount() view returns (uint256)",
  "function items(uint256) view returns (string name, address borrower, uint256 dueAt, uint256 requestedAt, uint8 status)",
  "function refunds(address) view returns (uint256)",
  "function collectedPenalties() view returns (uint256)",
  "function addItem(string)",
  "function renameItem(uint256, string)",
  "function borrow(uint256) payable",
  "function requestReturn(uint256)",
  "function confirmReturn(uint256)",
  "function withdrawRefund()",
  "function withdrawPenalties()",
  "event Borrowed(uint256 indexed id, address indexed borrower, uint256 dueAt, uint256 deposit)",
  "event ItemAdded(uint256 indexed id, string name)",
  "event ItemRenamed(uint256 indexed id, string previousName, string newName)",
  "event ReturnRequested(uint256 indexed id, uint256 requestedAt)",
  "event ReturnConfirmed(uint256 indexed id, address indexed borrower, uint256 refund, uint256 penalty)"
];

const $ = (id) => document.getElementById(id);
const wallet = window.ethereum;
const activityByAccount = new Map();
const dialogs = ["confirm", "item-dialog", "wallet-dialog"];
let session;
let walletVersion = 0;
let walletState = "disconnected";
let waitingForWallet = false;
let writing = false;

const shortAddress = (value) => value.slice(0, 6) + "…" + value.slice(-4);
const date = (seconds) => new Date(Number(seconds) * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function eth(value) {
  const [whole, fraction = ""] = ethers.formatEther(value).split(".");
  return whole + "." + fraction.padEnd(3, "0") + " ETH";
}

function addText(parent, tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  parent.append(element);
  return element;
}

function detail(list, label, value) {
  const row = document.createElement("div");
  addText(row, "dt", label);
  addText(row, "dd", value);
  list.append(row);
}

function notify(message, kind = "info", pending = false) {
  $("notice").hidden = !message;
  $("notice").dataset.kind = kind;
  $("notice-text").textContent = message;
  $("dismiss").hidden = pending;
}

function errorMessage(error) {
  const code = error.code;
  if (code === "ACTION_REJECTED" || code === 4001) return "Request declined in your wallet.";
  if (code === 4902) return "Enable " + NETWORK_NAME + " in your wallet, then try again.";
  if (code === "INSUFFICIENT_FUNDS") return "Your wallet does not have enough ETH for this transaction and its gas fee.";
  if (code === "CALL_EXCEPTION") return error.reason || "The contract rejected this action. Refresh and check the item or balance.";
  if (code === "NETWORK_ERROR" || code === "SERVER_ERROR") return "The wallet could not reach the network. Try again.";
  return error.shortMessage || error.message || "The request failed.";
}

function renderWallet() {
  const button = $("connect");
  const wrongNetwork = walletState === "wrong-network";
  $("network").toggleAttribute("data-mismatch", wrongNetwork);
  $("network-name").textContent = CHAIN_ID === 11155111n ? NETWORK_NAME + " testnet" : NETWORK_NAME;
  button.disabled = waitingForWallet || walletState === "loading";
  button.textContent = waitingForWallet || walletState === "loading" ? "Connecting…"
    : wrongNetwork ? "Switch network"
    : session ? shortAddress(session.account)
    : "Connect wallet";
  button.setAttribute("aria-label", session ? "Wallet details for " + session.account : button.textContent);
}

function renderControls() {
  const snapshot = session?.snapshot;
  $("refresh").hidden = !session;
  $("refresh").disabled = Boolean(session?.refreshing || writing);
  $("add-item").hidden = !session?.isAdmin || !snapshot;
  $("withdraw").hidden = !snapshot;
  $("penalty-row").hidden = !session?.isAdmin || !snapshot;
  for (const button of document.querySelectorAll("[data-write]")) button.disabled = writing;
  $("withdraw").disabled = writing || !snapshot?.refund;
  $("withdraw-penalties").disabled = writing || !snapshot?.penalties;
}

function renderInventory() {
  const current = session;
  const rows = current?.snapshot?.items;
  const query = $("search").value.trim().toLowerCase();
  const filter = $("filter").value;
  const visible = (rows || []).filter((item) => {
    if (!item.name.toLowerCase().includes(query)) return false;
    if (filter === "available") return item.status === 0n;
    if (filter === "mine") return item.borrower === current.account;
    if (filter === "returns") return item.status === 2n;
    return true;
  });

  $("inventory-summary").textContent = rows
    ? rows.length + " " + (rows.length === 1 ? "item" : "items") + " · " + rows.filter((item) => item.status === 0n).length + " available"
    : "Browse and manage equipment.";
  $("filters").hidden = !rows?.length;
  $("inventory-empty").hidden = visible.length > 0;
  $("inventory-table").hidden = visible.length === 0;
  if (!visible.length) {
    let title = "Connect to the lab";
    let message = "Connect your wallet to view availability and borrow equipment.";
    if (walletState === "wrong-network") {
      title = "Switch to " + NETWORK_NAME;
      message = "This inventory is deployed on " + NETWORK_NAME + ".";
    } else if (walletState === "loading" || current?.refreshing && !rows) {
      title = "Loading inventory";
      message = "Reading equipment from " + NETWORK_NAME + ".";
    } else if (walletState === "error" || current && !rows) {
      title = "Inventory unavailable";
      message = current ? "Select Refresh to try again." : "Check the connection message and try again.";
    } else if (rows?.length) {
      title = "No matching equipment";
      message = "Try another search or change the status filter.";
    } else if (rows) {
      title = "No equipment yet";
      message = current.isAdmin ? "Add an item to make it available for borrowing." : "Equipment will appear here after the lab adds it.";
    }
    $("empty-title").textContent = title;
    $("empty-message").textContent = message;
  }

  const active = document.activeElement?.dataset?.itemAction;
  $("items").replaceChildren(...visible.map((item) => renderItem(current, item)));
  if (active && visible.length) {
    const replacement = [...$("items").querySelectorAll("[data-item-action]")]
      .find((button) => button.dataset.itemAction === active);
    (replacement || $("search")).focus({ preventScroll: true });
  }
}

function renderItem(current, item) {
  const row = document.createElement("tr");
  const name = row.insertCell();
  addText(name, "div", item.name, "item-name");
  const mine = item.borrower === current.account;
  addText(name, "div", "Item #" + item.id + (mine ? " · Your loan" : ""), "item-meta");
  const status = addText(row.insertCell(), "span", ["Available", "Borrowed", "Return requested"][Number(item.status)], "badge");
  status.dataset.status = item.status.toString();
  addText(row.insertCell(), "span", item.dueAt ? "Due " + date(item.dueAt) : "—", "due");
  const actionCell = row.insertCell();
  actionCell.className = "item-controls";
  const actions = addText(actionCell, "div", "", "item-actions");
  const action = (label, handler, variant) => {
    const button = addText(actions, "button", label, variant);
    button.type = "button";
    button.disabled = writing;
    button.dataset.write = "";
    button.dataset.itemAction = label + "-" + item.id;
    button.setAttribute("aria-label", label + " " + item.name + " (item " + item.id + ")");
    button.addEventListener("click", handler);
  };
  if (item.status === 0n) action("Borrow", () => borrow(current, item));
  if (item.status === 1n && mine) {
    action("Request return", () => transact(current, "Request return", () => current.contract.requestReturn(item.id)));
  }
  if (item.status === 2n && current.isAdmin) {
    action("Confirm return", () => transact(current, "Confirm return", () => current.contract.confirmReturn(item.id)));
  }
  if (current.isAdmin) action("Rename", () => editItem(current, item), "secondary");
  return row;
}

function renderBalances() {
  const snapshot = session?.snapshot;
  $("refund").textContent = snapshot ? eth(snapshot.refund) : "—";
  $("penalties").textContent = snapshot ? eth(snapshot.penalties) : "—";
  $("fund-note").textContent = !session ? "Connect a wallet to view your balance."
    : !snapshot ? "Balance unavailable."
    : snapshot.refund > 0n ? "Ready to withdraw." : "Refunds appear after the lab confirms a return.";
}

function sameInventory(previous, items) {
  return previous?.length === items.length && items.every((item, index) => {
    const before = previous[index];
    return before.name === item.name && before.borrower === item.borrower && before.status === item.status
      && before.dueAt === item.dueAt && before.requestedAt === item.requestedAt;
  });
}

async function refresh(current, blockTag = "latest") {
  if (!current || current !== session || current.refreshing) return;
  current.refreshing = true;
  renderControls();
  try {
    const { contract, account, isAdmin, provider } = current;
    const height = blockTag === "latest" ? Number(await provider.send("eth_blockNumber", [])) : blockTag;
    if (current.snapshot && height <= current.snapshot.height) return;
    const at = { blockTag: height };
    const [count, refund, penalties] = await Promise.all([
      contract.itemCount(at), contract.refunds(account, at), isAdmin ? contract.collectedPenalties(at) : 0n
    ]);
    const items = [];
    // Keep concurrent reads bounded for wallet RPC providers.
    for (let start = 0; start < Number(count) && current === session; start += 12) {
      const batch = Array.from({ length: Math.min(12, Number(count) - start) }, async (_, index) => {
        const id = start + index;
        const { name, borrower, status, dueAt, requestedAt } = await contract.items(id, at);
        return { id, name, borrower, status, dueAt, requestedAt };
      });
      items.push(...await Promise.all(batch));
    }
    if (current !== session) return;
    const changed = !sameInventory(current.snapshot?.items, items);
    current.snapshot = { items, refund, penalties, height };
    if (changed) renderInventory();
    renderBalances();
  } finally {
    current.refreshing = false;
    if (current === session) {
      if (!current.snapshot) renderInventory();
      renderControls();
    }
  }
}

async function syncWallet() {
  const version = ++walletVersion;
  session = undefined;
  walletState = wallet && window.ethers ? "loading" : "disconnected";
  for (const id of dialogs) if ($(id).open) $(id).close("cancel");
  renderWallet();
  renderInventory();
  renderBalances();
  renderControls();
  renderActivity();
  if (!wallet || !window.ethers) return;

  try {
    const [accounts, chain] = await Promise.all([
      wallet.request({ method: "eth_accounts" }), wallet.request({ method: "eth_chainId" })
    ]);
    if (version !== walletVersion) return;
    if (!accounts.length || BigInt(chain) !== CHAIN_ID) {
      walletState = accounts.length ? "wrong-network" : "disconnected";
      return;
    }

    const address = ethers.getAddress(CONTRACT_ADDRESS);
    const account = ethers.getAddress(accounts[0]);
    const provider = new ethers.BrowserProvider(wallet);
    const signer = await provider.getSigner(account);
    if (await provider.getCode(address) === "0x") throw new Error("No contract was found at the configured address on " + NETWORK_NAME + ".");
    const contract = new ethers.Contract(address, ABI, signer);
    const [roll, admin, deposit, duration] = await Promise.all([
      contract.ROLL_NUMBER(), contract.admin(), contract.DEPOSIT(), contract.LOAN_PERIOD()
    ]);
    if (roll !== 245370n) throw new Error("The configured address belongs to a different lab contract.");
    if (version !== walletVersion) return;

    const current = { provider, account, contract, deposit, isAdmin: admin === account };
    session = current;
    walletState = "connected";
    $("deposit").textContent = eth(deposit);
    $("loan-period").textContent = duration % 60n === 0n ? duration / 60n + " minutes" : duration + " seconds";
    $("late-fee").textContent = eth(deposit / 10n);
    await refresh(current);
  } catch (error) {
    if (version !== walletVersion) return;
    if (!session) walletState = "error";
    notify(errorMessage(error), "error");
  } finally {
    if (version === walletVersion) {
      renderWallet();
      renderInventory();
      renderBalances();
      renderControls();
      renderActivity();
    }
  }
}

async function connect() {
  if (session) {
    const details = $("wallet-details");
    details.replaceChildren();
    detail(details, "Address", session.account);
    detail(details, "Network", NETWORK_NAME);
    detail(details, "Role", session.isAdmin ? "Lab admin" : "Borrower");
    $("wallet-dialog").showModal();
    return;
  }
  if (!wallet || !window.ethers) {
    notify(wallet ? "The wallet library failed to load. Check your connection and reload."
      : "Open this site in a browser with MetaMask or another Ethereum wallet.", "error");
    return;
  }
  waitingForWallet = true;
  notify("");
  renderWallet();
  try {
    if (walletState === "wrong-network") {
      await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + CHAIN_ID.toString(16) }] });
    } else {
      await wallet.request({ method: "eth_requestAccounts" });
    }
    await syncWallet();
  } catch (error) {
    notify(errorMessage(error), "error");
  } finally {
    waitingForWallet = false;
    renderWallet();
  }
}

function showDialog(dialog) {
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
}

async function borrow(current, item) {
  const payment = $("payment");
  payment.replaceChildren();
  detail(payment, "Equipment", item.name);
  detail(payment, "Deposit", eth(current.deposit));
  detail(payment, "Wallet", current.account);
  detail(payment, "Network", NETWORK_NAME);
  detail(payment, "Gas fee", "Shown in your wallet before you sign");
  if (await showDialog($("confirm")) === "pay") {
    await transact(current, "Borrow equipment", () => current.contract.borrow(item.id, { value: current.deposit }), borrowDetails);
  }
}

async function editItem(current, item) {
  $("item-title").textContent = item ? "Rename item" : "Add item";
  const input = $("item-name");
  input.setCustomValidity("");
  input.value = item?.name || "";
  if (await showDialog($("item-dialog")) !== "save") return;
  const name = input.value.trim();
  await transact(current, item ? "Rename item" : "Add item", () => item
    ? current.contract.renameItem(item.id, name) : current.contract.addItem(name));
}

function borrowDetails(current, tx, receipt) {
  const parsed = current.contract.interface.parseTransaction({ data: tx.data, value: tx.value });
  const fields = [
    ["Block number", receipt.blockNumber], ["Gas used", receipt.gasUsed.toString()],
    ["Value", eth(tx.value)], ["Input data", tx.data],
    ["Function selector", tx.data.slice(0, 10) + " → " + parsed.signature + " · item " + parsed.args[0]]
  ];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== CONTRACT_ADDRESS.toLowerCase()) continue;
    const event = current.contract.interface.parseLog(log);
    if (event?.name !== "Borrowed") continue;
    const { id, borrower, dueAt, deposit } = event.args;
    fields.push(["Borrowed event", "Item " + id + " · " + borrower + "\nDue " + date(dueAt) + " · " + eth(deposit)]);
    fields.push(["Event topics", log.topics.join("\n")], ["Event data", log.data]);
  }
  return fields;
}

function renderActivity() {
  const entries = activityByAccount.get(session?.account) || [];
  const list = $("activity-list");
  const expanded = new Set([...list.querySelectorAll("details[open]")].map((section) => section.dataset.hash));
  $("activity-empty").hidden = entries.length > 0;
  list.hidden = entries.length === 0;
  list.replaceChildren();
  for (const entry of entries) {
    const item = document.createElement("li");
    const row = addText(item, "div", "", "activity-row");
    addText(row, "strong", entry.label);
    const badge = addText(row, "span", entry.status, "badge");
    badge.dataset.status = entry.status.toLowerCase();
    if (EXPLORER_URL) {
      const link = addText(row, "a", "View transaction", "transaction-link");
      link.href = EXPLORER_URL + "/tx/" + entry.hash;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    const disclosure = addText(item, "details", "", "receipt");
    disclosure.dataset.hash = entry.hash;
    disclosure.open = expanded.has(entry.hash);
    addText(disclosure, "summary", "Transaction details");
    const details = addText(disclosure, "dl", "", "details");
    detail(details, "Hash", entry.hash);
    for (const [title, value] of entry.fields || []) detail(details, title, value);
    list.append(item);
  }
}

async function transact(current, label, send, makeDetails) {
  if (!current || current !== session || writing) return;
  writing = true;
  renderControls();
  let entry;
  try {
    const [accounts, chain] = await Promise.all([
      wallet.request({ method: "eth_accounts" }), wallet.request({ method: "eth_chainId" })
    ]);
    if (current !== session || accounts[0]?.toLowerCase() !== current.account.toLowerCase() || BigInt(chain) !== CHAIN_ID) {
      throw new Error("Your wallet changed. Review the action and try again.");
    }

    notify("Confirm the transaction in your wallet.", "info", true);
    let tx = await send();
    entry = { hash: tx.hash, label, status: "Pending" };
    activityByAccount.set(current.account, [entry, ...(activityByAccount.get(current.account) || [])].slice(0, 12));
    renderActivity();
    if (current === session) notify("Transaction submitted. Waiting for confirmation.", "info", true);

    let receipt;
    try {
      receipt = await tx.wait(1, 180000);
    } catch (error) {
      if (error.code !== "TRANSACTION_REPLACED" || error.cancelled) throw error;
      tx = error.replacement;
      entry.hash = tx.hash;
      receipt = error.receipt;
    }
    if (receipt?.status !== 1) {
      entry.status = "Failed";
      throw new Error("The transaction reverted on chain.");
    }

    entry.status = "Confirmed";
    entry.fields = [["Block number", receipt.blockNumber]];
    if (makeDetails) {
      try {
        entry.fields = makeDetails(current, tx, receipt);
      } catch (error) {
        console.warn("Could not decode borrow details.", error);
      }
    }
    if (current === session) {
      notify(label + " confirmed.", "success");
      try {
        await refresh(current);
      } catch {
        if (current === session) notify(label + " confirmed. Select Refresh to update the inventory.", "success");
      }
    }
  } catch (error) {
    if (entry && error.cancelled) entry.status = "Cancelled";
    if (entry && error.receipt?.status === 0) entry.status = "Failed";
    if (current === session) {
      if (entry?.status === "Pending") notify("Confirmation is unavailable. Check the transaction's status in Activity.");
      else if (error.cancelled) notify("The transaction was cancelled in your wallet.", "error");
      else notify(errorMessage(error), "error");
    }
  } finally {
    writing = false;
    renderControls();
    renderActivity();
  }
}

$("connect").addEventListener("click", connect);
$("dismiss").addEventListener("click", () => notify(""));
$("add-item").addEventListener("click", () => editItem(session));
$("refresh").addEventListener("click", () => refresh(session).catch((error) => notify(errorMessage(error), "error")));
$("withdraw").addEventListener("click", () => transact(session, "Withdraw refund", () => session.contract.withdrawRefund()));
$("withdraw-penalties").addEventListener("click", () => transact(session, "Withdraw fees", () => session.contract.withdrawPenalties()));
$("search").addEventListener("input", renderInventory);
$("filter").addEventListener("change", renderInventory);

$("item-name").addEventListener("input", (event) => event.target.setCustomValidity(""));
$("item-form").addEventListener("submit", (event) => {
  if (event.submitter?.value === "cancel") return;
  const input = $("item-name");
  const length = new TextEncoder().encode(input.value.trim()).length;
  if (length > 0 && length <= 80) return;
  event.preventDefault();
  input.setCustomValidity("Use an equipment name between 1 and 80 UTF-8 bytes.");
  input.reportValidity();
});

function updateNavigation() {
  const section = ["#withdrawals", "#activity"].includes(location.hash) ? location.hash : "#inventory";
  for (const link of document.querySelectorAll(".sidebar nav a")) {
    if (link.hash === section) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}

for (const event of ["accountsChanged", "chainChanged", "disconnect", "connect"]) {
  wallet?.on?.(event, () => {
    notify("");
    void syncWallet();
  });
}
window.addEventListener("hashchange", updateNavigation);
updateNavigation();
void syncWallet();

setInterval(() => {
  if (!session || writing || document.hidden) return;
  refresh(session).catch(() => {});
}, 12000);
