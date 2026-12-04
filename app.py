import os
import json
import time
import threading
import urllib.parse
import datetime
import tkinter as tk
from tkinter import messagebox, ttk, simpledialog

from tkcalendar import DateEntry
import pandas as pd
from bs4 import BeautifulSoup
from openpyxl import Workbook, load_workbook
from openpyxl.styles import PatternFill
from openpyxl.utils.dataframe import dataframe_to_rows
from openpyxl.chart import LineChart, Reference

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.chrome.options import Options
from webdriver_manager.chrome import ChromeDriverManager
import selenium.webdriver.chrome.webdriver

from floormap import FloorMapWindow, parse_all_machines, save_all_machines
from analysis import parse_detail_rows, save_detail_data
from scoring import (
    SCORE_HIGH, SCORE_MID, SCORE_LOW, HIGH_PROB_THRESHOLD,
    parse_prob, score_machine, score_tier, build_trend_tables,
    HANAHANA_MODELS, JUGGLER_MODELS,
)

# 画面に表示する対象機種（グループ名: [(機種名, 初期チェック)]）
# 機種名はみんレポの表記と一致させること
TARGET_GROUPS = {
    "ハナハナ": [(m, True) for m in HANAHANA_MODELS],
    "ジャグラー": [(m, True) for m in JUGGLER_MODELS],
}
ALL_MODELS = [m for models in TARGET_GROUPS.values() for m, _ in models]

# 3段階の色定義（スコアで判定。閾値は scoring.py を参照）
# 赤 — 高設定濃厚
COLOR_HIGH = "FFFF4444"
# ゴールド（黄） — 高設定期待
COLOR_MID = "FFFFD700"
# 水色 — 中間設定以上の可能性
COLOR_LOW = "FF87CEEB"
FILL_HIGH = PatternFill(start_color=COLOR_HIGH, end_color=COLOR_HIGH, fill_type="solid")
FILL_MID = PatternFill(start_color=COLOR_MID, end_color=COLOR_MID, fill_type="solid")
FILL_LOW = PatternFill(start_color=COLOR_LOW, end_color=COLOR_LOW, fill_type="solid")

# 色コード→段階値のマッピング（履歴シート読み取り用）
COLOR_TO_TIER = {
    COLOR_HIGH: "high",   # 設定6
    COLOR_MID: "mid",     # 設定4-5
    COLOR_LOW: "low",     # 設定3
    # 旧フォーマットとの互換性
    "FFFF0000": "high",
    "FF90EE90": "mid",
}
TIER_TO_FILL = {
    "high": FILL_HIGH,
    "mid": FILL_MID,
    "low": FILL_LOW,
}

SETTINGS_FILE = "settings.json"

def parse_date_label(lbl):
    """'9/10' 形式の日付ラベルを date に変換する（年は現在日付から推定）。"""
    try:
        m, d = map(int, str(lbl).split('/'))
        now = datetime.datetime.now()
        y = now.year
        if m > now.month + 2:
            y -= 1
        return datetime.date(y, m, d)
    except:
        return datetime.date(1900, 1, 1)

def clean_int(val_str):
    if val_str is None:
        return None
    s = str(val_str).strip().replace(",", "").replace("+", "").replace("▲", "-").replace("▼", "-")
    s = s.translate(str.maketrans("０１２３４５６７８９", "0123456789"))
    try:
        return int(s)
    except ValueError:
        return None

class MinRepoApp:
    def __init__(self, root):
        self.root = root
        self.root.title("みんレポ データ抽出・エクセル更新ツール")
        self.root.geometry("640x680")

        self.history = self.load_settings()
        
        # Frame
        frame = ttk.Frame(root, padding="15")
        frame.pack(fill=tk.BOTH, expand=True)
        
        # URL Input
        ttk.Label(frame, text="店舗のURL (特定の日付ページ、または店舗トップページ):").pack(anchor=tk.W, pady=(0, 2))
        
        url_frame = ttk.Frame(frame)
        url_frame.pack(fill=tk.X, pady=(0, 10))
        
        self.url_var = tk.StringVar()
        self.url_combo = ttk.Combobox(url_frame, textvariable=self.url_var, width=50)
        self.update_combo_values()
        self.url_combo.pack(side=tk.LEFT, fill=tk.X, expand=True)
            
        ttk.Button(url_frame, text="マイリストに追加", command=self.add_to_mylist).pack(side=tk.RIGHT, padx=(5, 0))
        
        # Date Input
        date_frame = ttk.LabelFrame(frame, text="対象期間 (タグページ指定時のみ有効)", padding=10)
        date_frame.pack(fill=tk.X, pady=(0, 15))
        
        yesterday = datetime.datetime.now() - datetime.timedelta(days=1)
        
        ttk.Label(date_frame, text="開始日:").grid(row=0, column=0, padx=5, pady=5, sticky=tk.W)
        self.start_cal = DateEntry(date_frame, width=12, background='darkblue',
                                   foreground='white', borderwidth=2,
                                   year=yesterday.year, month=yesterday.month, day=yesterday.day,
                                   date_pattern='yyyy-mm-dd')
        self.start_cal.grid(row=0, column=1, padx=5, pady=5)
        
        ttk.Label(date_frame, text="～").grid(row=0, column=2, padx=5, pady=5)
        
        ttk.Label(date_frame, text="終了日:").grid(row=0, column=3, padx=5, pady=5, sticky=tk.W)
        self.end_cal = DateEntry(date_frame, width=12, background='darkblue',
                                 foreground='white', borderwidth=2,
                                 year=yesterday.year, month=yesterday.month, day=yesterday.day,
                                 date_pattern='yyyy-mm-dd')
        self.end_cal.grid(row=0, column=4, padx=5, pady=5)
        
        # Targets
        target_header = ttk.Frame(frame)
        target_header.pack(fill=tk.X, pady=(0, 2))
        ttk.Label(target_header, text="対象機種:").pack(side=tk.LEFT)
        ttk.Button(target_header, text="機種名の設定（店舗ごとの表記）",
                   command=self.open_alias_dialog).pack(side=tk.RIGHT)
        self.targets = {}
        groups_frame = ttk.Frame(frame)
        groups_frame.pack(fill=tk.X)
        for col, (group, models) in enumerate(TARGET_GROUPS.items()):
            lf = ttk.LabelFrame(groups_frame, text=group, padding=5)
            lf.grid(row=0, column=col, sticky=tk.N + tk.W + tk.E, padx=(0, 10))
            for model, default in models:
                var = tk.BooleanVar(value=default)
                self.targets[model] = var
                ttk.Checkbutton(lf, text=model, variable=var).pack(anchor=tk.W)

        self.fetch_all_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(frame, text="全台データ（フロアマップ用の差枚）も取得する",
                        variable=self.fetch_all_var).pack(anchor=tk.W, pady=(10, 0))

        # Run button
        btn_row = ttk.Frame(frame)
        btn_row.pack(pady=20)
        self.run_btn = ttk.Button(btn_row, text="データ取得＆エクセル更新", command=self.start_scraping)
        self.run_btn.pack(side=tk.LEFT)
        ttk.Button(btn_row, text="フロアマップを開く", command=self.open_floor_map).pack(side=tk.LEFT, padx=(10, 0))
        
        # Status
        self.status_var = tk.StringVar()
        self.status_var.set("待機中...")
        ttk.Label(frame, textvariable=self.status_var, foreground="blue").pack(anchor=tk.W)
        
    def load_settings(self):
        # Handle both old format (list of urls) and new format (list of dicts)
        self.aliases = {}
        if os.path.exists(SETTINGS_FILE):
            try:
                with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    aliases = data.get("aliases", {})
                    if isinstance(aliases, dict):
                        self.aliases = {k: [str(n) for n in v] for k, v in aliases.items() if isinstance(v, list)}
                    urls = data.get("urls", [])
                    history = []
                    for item in urls:
                        if isinstance(item, str):
                            history.append({"name": "名称未設定", "url": item})
                        elif isinstance(item, dict):
                            history.append(item)
                    return history
            except:
                return []
        return []

    def save_settings(self):
        try:
            with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
                json.dump({"urls": self.history, "aliases": self.aliases}, f, ensure_ascii=False, indent=4)
        except Exception as e:
            print("Failed to save settings:", e)

    def open_alias_dialog(self):
        """機種ごとに、店舗で使われている表記（別名）を登録する画面。"""
        win = tk.Toplevel(self.root)
        win.title("機種名の設定")
        win.transient(self.root)
        win.grab_set()
        body = ttk.Frame(win, padding=12)
        body.pack(fill=tk.BOTH, expand=True)
        ttk.Label(body, text=(
            "店舗によって機種名の表記が違う場合、みんレポに表示されている名前をそのまま入力してください。\n"
            "複数ある場合は「,」で区切ります（例: ファンキージャグラー２ＫＴ, ファンキージャグラー2）。\n"
            "空欄なら左の基準名で探します。エクセル・CSVには常に基準名で記録されます。"),
            foreground="gray", justify=tk.LEFT).grid(row=0, column=0, columnspan=2, sticky=tk.W, pady=(0, 8))
        ttk.Label(body, text="基準名").grid(row=1, column=0, sticky=tk.W)
        ttk.Label(body, text="店舗での表記（別名）").grid(row=1, column=1, sticky=tk.W)
        entries = {}
        for i, model in enumerate(ALL_MODELS, 2):
            ttk.Label(body, text=model).grid(row=i, column=0, sticky=tk.W, padx=(0, 10), pady=1)
            var = tk.StringVar(value=", ".join(self.aliases.get(model, [])))
            ttk.Entry(body, textvariable=var, width=45).grid(row=i, column=1, sticky=tk.W + tk.E, pady=1)
            entries[model] = var

        def save():
            new = {}
            for model, var in entries.items():
                raw = var.get().replace("，", ",").replace("、", ",")
                names = [n.strip() for n in raw.split(",") if n.strip()]
                if names:
                    new[model] = names
            self.aliases = new
            self.save_settings()
            win.destroy()

        btns = ttk.Frame(body)
        btns.grid(row=len(ALL_MODELS) + 2, column=0, columnspan=2, sticky=tk.E, pady=(10, 0))
        ttk.Button(btns, text="保存", command=save).pack(side=tk.RIGHT)
        ttk.Button(btns, text="キャンセル", command=win.destroy).pack(side=tk.RIGHT, padx=(0, 5))

    def update_combo_values(self):
        values = [f"{item['name']} - {item['url']}" for item in self.history]
        self.url_combo['values'] = values
        if values:
            self.url_combo.current(0)

    def add_to_mylist(self):
        raw_val = self.url_var.get().strip()
        if not raw_val:
            return
            
        url = raw_val
        if " - http" in raw_val:
            url = raw_val.split(" - http")[1]
            url = "http" + url
            
        # Check if already exists
        if any(item['url'] == url for item in self.history):
            messagebox.showinfo("お知らせ", "このURLは既にマイリストに存在します。")
            return
            
        name = simpledialog.askstring("店舗名の入力", "マイリストに表示する店舗名を入力してください：", parent=self.root)
        if name:
            self.history.insert(0, {"name": name, "url": url})
            self.save_settings()
            self.update_combo_values()
            messagebox.showinfo("追加完了", f"「{name}」をマイリストに追加しました。")

    def open_floor_map(self):
        store = None
        raw = self.url_var.get().strip()
        if " - http" in raw:
            name = raw.split(" - http")[0].strip()
            if name and name not in ("自動保存", "名称未設定"):
                store = name
        FloorMapWindow(self.root, store)

    def log(self, msg):
        self.status_var.set(msg)
        self.root.update_idletasks()

    def start_scraping(self):
        raw_val = self.url_var.get().strip()
        if not raw_val:
            messagebox.showerror("エラー", "URLを入力してください。")
            return
            
        url = raw_val
        if " - http" in raw_val:
            url = raw_val.split(" - http")[1]
            url = "http" + url
            
        target_models = [m for m, v in self.targets.items() if v.get()]
        if not target_models and not self.fetch_all_var.get():
            messagebox.showerror("エラー", "対象機種を1つ以上選択してください。")
            return

        self.run_btn.config(state=tk.DISABLED)
        
        # Save URL if not in history
        if not any(item['url'] == url for item in self.history):
            self.history.insert(0, {"name": "自動保存", "url": url})
            self.save_settings()
            self.update_combo_values()
        
        start_dt = self.start_cal.get_date()
        end_dt = self.end_cal.get_date()
        if start_dt > end_dt:
            start_dt, end_dt = end_dt, start_dt
            
        # Run in thread
        threading.Thread(target=self.run_process, args=(url, start_dt, end_dt, target_models), daemon=True).start()

    def run_process(self, url, start_dt, end_dt, target_models, extra_models=()):
        driver = None
        try:
            self.log("ブラウザを起動しています...")
            options = Options()
            options.add_argument('--window-size=1024,768')
            options.add_experimental_option("excludeSwitches", ["enable-automation"])
            options.add_experimental_option('useAutomationExtension', False)
            
            # Chromeのインストールパスを自動探索して設定
            chrome_paths = [
                os.path.join(os.environ.get("ProgramFiles", "C:\\Program Files"), "Google\\Chrome\\Application\\chrome.exe"),
                os.path.join(os.environ.get("ProgramFiles(x86)", "C:\\Program Files (x86)"), "Google\\Chrome\\Application\\chrome.exe"),
                os.path.join(os.environ.get("LOCALAPPDATA", "C:\\Users\\" + os.getlogin() + "\\AppData\\Local"), "Google\\Chrome\\Application\\chrome.exe")
            ]
            for path in chrome_paths:
                if os.path.exists(path):
                    options.binary_location = path
                    break
            
            driver = webdriver.Chrome(options=options)
            
            driver.execute_cdp_cmd("Page.addScriptToEvaluateOnNewDocument", {
                "source": "Object.defineProperty(navigator, 'webdriver', {get: () => undefined})"
            })

            self.log("メインページにアクセス中...")
            driver.get(url)
            time.sleep(3)
            
            soup_main = BeautifulSoup(driver.page_source, "html.parser")
            
            urls_to_process = []
            
            # Check if it's a tag (top) page instead of a specific date
            if "/tag/" in url or soup_main.select_one(".table_wrap th:contains('日付')"):
                self.log("店舗トップページを検出しました。期間内の日付ページを探します...")
                rows = soup_main.select(".table_wrap tr")
                for row in rows:
                    a_tag = row.select_one("td a")
                    if a_tag and "href" in a_tag.attrs:
                        date_str = a_tag.text.strip().split('(')[0] # e.g. "7/14"
                        try:
                            m, d = map(int, date_str.split('/'))
                            y = end_dt.year
                            if m > end_dt.month + 3:
                                y -= 1
                            page_dt = datetime.date(y, m, d)
                            
                            if start_dt <= page_dt <= end_dt:
                                label = f"{m}/{d}"
                                urls_to_process.append((a_tag['href'], label, page_dt))
                        except:
                            pass
                
                if not urls_to_process:
                    self.log("指定期間内の日付ページが見つかりませんでした。")
                    raise Exception("指定期間内の日付ページが見つかりませんでした。")
                    
                # Sort chronologically (oldest first) so they are appended to excel from left to right
                urls_to_process.sort(key=lambda x: x[2])
            else:
                label = f"{start_dt.month}/{start_dt.day}"
                urls_to_process.append((url, label, start_dt))
                
            store_name = "店舗不明"
            h1 = soup_main.find("h1")
            if h1:
                store_name = h1.text.strip().replace(" ", "_")
            
            total_pages = len(urls_to_process)
            self.log(f"店舗: {store_name} / 計{total_pages}日分のデータを取得します...")
            
            for idx, (target_url, date_label, _) in enumerate(urls_to_process, 1):
                self.log(f"[{idx}/{total_pages}] {date_label} のデータを探索中...")
                driver.get(target_url)
                time.sleep(3)
                
                soup_day = BeautifulSoup(driver.page_source, "html.parser")

                if self.fetch_all_var.get():
                    self.log(f"[{idx}/{total_pages}] {date_label} の全台データを取得中...")
                    try:
                        driver.get(target_url.split("?")[0] + "?kishu=all")
                        time.sleep(3)
                        all_rows = parse_all_machines(BeautifulSoup(driver.page_source, "html.parser"), date_label)
                        save_all_machines(store_name, date_label, all_rows)
                    except Exception as all_err:
                        print("全台データの取得に失敗:", all_err)
                
                all_names = [n for m in ALL_MODELS for n in self.model_names(m)]
                day_target_urls = self.find_model_links(
                    soup_day, target_url, {m: self.model_names(m) for m in target_models}, all_names)

                if not day_target_urls:
                    for model in target_models:
                        # 別名が登録されていればそちらを優先して使う
                        day_target_urls[model] = (target_url.split("?")[0] + "?kishu="
                                                  + urllib.parse.quote(self.model_names(model)[0]))
                
                extracted_data = []
                
                for model in target_models:
                    if model not in day_target_urls:
                        continue
                    self.log(f"[{idx}/{total_pages}] {date_label} - {model} のデータを取得中...")
                    driver.get(day_target_urls[model])
                    time.sleep(3)
                    
                    soup = BeautifulSoup(driver.page_source, "html.parser")
                    tables = soup.select(".table_wrap table")
                    
                    if not tables:
                        continue
                        
                    for table in tables:
                        for tr in table.find_all("tr"):
                            tds = tr.find_all("td")
                            if len(tds) >= 9:
                                machine_num_str = tds[0].text.strip()
                                machine_num = clean_int(machine_num_str)
                                if machine_num is None:
                                    continue
                                
                                try:
                                    diff_medals = clean_int(tds[1].text.strip())
                                    rotations = clean_int(tds[2].text.strip())
                                    if diff_medals is None: diff_medals = 0
                                    if rotations is None: rotations = 0
                                    
                                    total_prob_str = tds[6].text.strip()
                                    bb_prob_str = tds[7].text.strip()
                                    rb_prob_str = tds[8].text.strip()
                                    
                                    bb_denom = parse_prob(bb_prob_str)
                                    rb_denom = parse_prob(rb_prob_str)
                                    total_denom = parse_prob(total_prob_str)
                                    result = score_machine(model, rotations, bb_denom, rb_denom, total_denom,
                                                           diff=diff_medals)

                                    extracted_data.append({
                                        "機種名": model,
                                        "台番号": machine_num,
                                        "回転数": rotations,
                                        "差枚数": diff_medals,
                                        "合成確率": total_prob_str,
                                        "BB確率": bb_prob_str,
                                        "RB確率": rb_prob_str,
                                        "予想設定": result["予想設定"],
                                        "日付": date_label,
                                        "BB回数": result["BB回数"],
                                        "RB回数": result["RB回数"],
                                        "ぶどう回数": result["ぶどう回数"],
                                        "ぶどう確率": result["ぶどう確率"],
                                        "期待設定": result["期待設定"],
                                        "高設定期待度": result["高設定期待度"],
                                        "スコア": result["スコア"],
                                    })
                                except:
                                    pass
                
                # その他の機種の詳細（BB・RB など）。エクセルには入れず、分析用のCSVにだけ保存する
                extra = [m for m in (extra_models or []) if m not in target_models]
                detail_rows = []
                for j, model in enumerate(extra, 1):
                    self.log(f"[{idx}/{total_pages}] {date_label} - その他の機種 {j}/{len(extra)}: {model}")
                    try:
                        driver.get(target_url.split("?")[0] + "?kishu=" + urllib.parse.quote(model))
                        time.sleep(2.5)
                        detail_rows += parse_detail_rows(BeautifulSoup(driver.page_source, "html.parser"),
                                                         model, date_label)
                    except Exception as detail_err:
                        print("詳細データの取得に失敗:", model, detail_err)
                if detail_rows:
                    save_detail_data(store_name, date_label, detail_rows, extra)

                if extracted_data:
                    self.log(f"[{idx}/{total_pages}] {date_label} のエクセルを更新中...")
                    self.update_excel(store_name, date_label, extracted_data)
                elif not detail_rows:
                    self.log(f"[{idx}/{total_pages}] {date_label} のデータはありませんでした。")
                    
            driver.quit()
            self.log("完了しました！")
            self.on_done(store_name)

        except Exception as e:
            self.log(f"エラー発生: {str(e)}")
            self.on_error(str(e))
        finally:
            if driver:
                try:
                    driver.quit()
                except:
                    pass
            self.on_finished()

    # ---- 取得処理の結果の知らせ方（画面ごとに差し替えられるようにしてある）
    def on_done(self, store_name):
        messagebox.showinfo("完了", f"処理が完了しました！\n{store_name}_hanahana_analysis.xlsx を確認してください。")

    def on_error(self, msg):
        messagebox.showerror("エラー", f"予期せぬエラーが発生しました:\n{msg}")

    def on_finished(self):
        self.run_btn.config(state=tk.NORMAL)

    def model_names(self, model):
        """機種（基準名）に対応するみんレポ上の表記一覧。登録した別名 → 基準名 の順。"""
        names = [a for a in self.aliases.get(model, []) if a]
        if model not in names:
            names.append(model)
        return names

    @staticmethod
    def find_model_links(soup_day, target_url, model_names, all_names=None):
        """日付ページから各機種のリンクを探す。戻り値は {基準名: URL}。
        model_names: {基準名: [みんレポでの表記, ...]}
        all_names  : 部分一致の誤判定チェックに使う全表記（未チェックの機種も含む）
        表記の完全一致を優先する（「マイジャグラーV」が「マイジャグラーVI」に誤マッチしないように）。
        """
        if isinstance(model_names, (list, tuple)):
            model_names = {m: [m] for m in model_names}
        if all_names is None:
            all_names = list(ALL_MODELS) + [n for names in model_names.values() for n in names]
        exact = {}
        partial = {}
        for link in soup_day.find_all("a", href=True):
            text = link.text.strip()
            href = link['href']
            full_url = target_url.split("?")[0] + href if href.startswith("?") else href
            query = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
            kishu = query.get("kishu", [None])[0]
            href_path = urllib.parse.unquote(href.split("?")[0]).rstrip("/")
            for model, names in model_names.items():
                for name in names:
                    if text == name or kishu == name or href_path.endswith("/" + name):
                        exact[model] = full_url
                    elif name in text:
                        # 部分一致は、より長い別の機種名（未チェック含む）にも一致する場合は採用しない
                        if not any(other != name and name in other and other in text for other in all_names):
                            partial.setdefault(model, full_url)
        return {**partial, **exact}

    def update_excel(self, store_name, date_label, extracted_data):
        # Sanitize store name for filename
        safe_store_name = "".join(c for c in store_name if c not in r'\/:*?"<>|')
        excel_name = f"{safe_store_name}_hanahana_analysis.xlsx"
        excel_path = os.path.join(os.getcwd(), excel_name)
        
        df = pd.DataFrame(extracted_data)
        
        if os.path.exists(excel_path):
            wb = load_workbook(excel_path)
        else:
            wb = Workbook()
            wb.remove(wb.active)
            
        # --- 最新データ ---
        sheet_latest = "最新データ"
        if sheet_latest in wb.sheetnames:
            ws_latest = wb[sheet_latest]
            ws_latest.delete_rows(1, ws_latest.max_row)
        else:
            ws_latest = wb.create_sheet(sheet_latest)

        for r in dataframe_to_rows(df, index=False, header=True):
            ws_latest.append(r)
            
        # スコアは回転数を考慮済みなので、回転数の足切りはせずスコアだけで色分けする
        col_idx_score = df.columns.get_loc("スコア") + 1

        for row in range(2, ws_latest.max_row + 1):
            fill = TIER_TO_FILL.get(score_tier(ws_latest.cell(row=row, column=col_idx_score).value))
            if fill:
                for col in range(1, ws_latest.max_column + 1):
                    ws_latest.cell(row=row, column=col).fill = fill
                        
        # --- 台番号別・履歴 ---
        sheet_history = "台番号別・履歴"
        if sheet_history in wb.sheetnames:
            ws_history = wb[sheet_history]
        else:
            ws_history = wb.create_sheet(sheet_history)
            ws_history.append(["機種名", "台番号"])

        headers = [cell.value for cell in ws_history[1]]
        # Noneや空文字のヘッダーを除外して、有効な日付のみを取得する
        existing_dates = [h for h in headers[2:] if h is not None and str(h).strip() != ""] if len(headers) > 2 else []

        history_rows = {}
        history_colors = {}

        # 有効な日付ヘッダーとその実際の列位置のマッピングを構築
        date_col_map = {}
        for col_idx, h in enumerate(headers[2:], 3):
            if h is not None and str(h).strip() != "":
                date_col_map[h] = col_idx

        for row in range(2, ws_history.max_row + 1):
            model = ws_history.cell(row=row, column=1).value
            machine = ws_history.cell(row=row, column=2).value
            if model and machine:
                try:
                    machine = int(str(machine).strip())
                except ValueError:
                    continue
                model = str(model).strip()
                key = (model, machine)
                history_rows[key] = {}
                for date_lbl, col_idx in date_col_map.items():
                    val = ws_history.cell(row=row, column=col_idx).value
                    # Noneや空文字をスキップし、数値データのみ保持
                    if val is not None and str(val).strip() != "":
                        try:
                            val = int(str(val).strip().replace(",", ""))
                        except ValueError:
                            pass
                        history_rows[key][date_lbl] = val
                    
                    fill = ws_history.cell(row=row, column=col_idx).fill
                    if fill and fill.fill_type is not None and fill.start_color:
                        try:
                            color_rgb = fill.start_color.rgb
                            if color_rgb and color_rgb != "00000000":
                                tier = COLOR_TO_TIER.get(color_rgb)
                                if tier:
                                    history_colors[(model, machine, date_lbl)] = tier
                        except (AttributeError, TypeError):
                            pass

        # Noneを含まないクリーンな日付セットを構築
        all_dates = set(d for d in existing_dates if d is not None and str(d).strip() != "")
        all_dates.add(date_label)

        for _, row_data in df.iterrows():
            model = str(row_data["機種名"]).strip()
            machine = int(row_data["台番号"])
            diff = row_data["差枚数"]

            key = (model, machine)
            if key not in history_rows:
                history_rows[key] = {}

            history_rows[key][date_label] = diff

            tier = score_tier(row_data["スコア"])
            if tier:
                history_colors[(model, machine, date_label)] = tier
            else:
                history_colors.pop((model, machine, date_label), None)

        # 日付ヘッダーを時系列（昇順）にソート
        sorted_dates = sorted(list(all_dates), key=parse_date_label)

        # 既存の履歴シートを削除して新規作成（古いゴミセルやスタイルを完全に消去）
        del wb[sheet_history]
        ws_history = wb.create_sheet(sheet_history)
        ws_history.append(["機種名", "台番号"] + sorted_dates)

        sorted_keys = sorted(history_rows.keys(), key=lambda x: (x[0], x[1]))
        for key in sorted_keys:
            model, machine = key
            row_values = [model, machine]
            for date_lbl in sorted_dates:
                val = history_rows[key].get(date_lbl)
                # データが存在しない場合は None を指定して完全に空のセルにする
                row_values.append(val if (val is not None and str(val).strip() != "") else None)
            
            ws_history.append(row_values)
            
            current_row_idx = ws_history.max_row
            for col_idx, date_lbl in enumerate(sorted_dates, 3):
                tier = history_colors.get((model, machine, date_lbl))
                fill_obj = TIER_TO_FILL.get(tier)
                if fill_obj:
                    ws_history.cell(row=current_row_idx, column=col_idx).fill = fill_obj

        # --- 推移グラフシートの作成 ---
        self.create_trend_chart(wb, df, date_label, excel_path)

        # --- CSV保存 → 蓄積データ全体から傾向分析シートを作成 ---
        combined_df = self.save_csv(safe_store_name, date_label, df)
        if combined_df is not None:
            self.create_analysis_sheet(wb, combined_df)

        wb.save(excel_path)

    def save_csv(self, safe_store_name, date_label, df):
        """NotebookLM用: 1つのCSVに蓄積する。蓄積後の全データを返す。"""
        try:
            csv_dir = os.path.join(os.getcwd(), "csv_data")
            if not os.path.exists(csv_dir):
                os.makedirs(csv_dir)
            
            csv_name = f"{safe_store_name}_all_data.csv"
            csv_path = os.path.join(csv_dir, csv_name)
            
            # 既存のCSVがある場合は読み込んで結合する
            if os.path.exists(csv_path):
                try:
                    existing_df = pd.read_csv(csv_path, encoding="utf-8-sig")
                    # 重複を防ぐため、今回と同じ日付のデータを一旦削除
                    existing_df = existing_df[existing_df["日付"] != date_label]
                    combined_df = pd.concat([existing_df, df], ignore_index=True)
                except Exception as read_err:
                    print("Failed to read existing CSV, overwriting:", read_err)
                    combined_df = df
            else:
                combined_df = df

            # 一時的にソート用のキーを追加してソート
            combined_df["_sort_date"] = combined_df["日付"].astype(str).apply(parse_date_label)
            combined_df = combined_df.sort_values(by=["_sort_date", "機種名", "台番号"])
            combined_df = combined_df.drop(columns=["_sort_date"])

            # 文字化け防止のため UTF-8 with BOM で保存
            combined_df.to_csv(csv_path, index=False, encoding="utf-8-sig")
            return combined_df
        except Exception as e:
            print("Failed to save CSV:", e)
            return None

    def create_analysis_sheet(self, wb, all_df):
        """蓄積データ全体から「傾向分析」シートを作成する。
        日別・台番号別・末尾別・日付末尾別・曜日別に平均スコアと高設定判定回数を並べる。
        """
        try:
            from openpyxl.styles import Font
            from openpyxl.utils import get_column_letter

            tables = build_trend_tables(all_df, parse_date_label)
            if not tables:
                return

            sheet_name = "傾向分析"
            if sheet_name in wb.sheetnames:
                del wb[sheet_name]
            ws = wb.create_sheet(sheet_name, 0)
            bold = Font(bold=True)

            ws.cell(row=1, column=1, value=(
                f"スコア: 0=最低設定 / 50=判断材料なし / 100=最高設定。回転数が少ない台は50に寄る。"
                f"  色: 赤≧{SCORE_HIGH} 黄≧{SCORE_MID} 青≧{SCORE_LOW}"
                f"  高設定判定 = 設定4以上の確率が{HIGH_PROB_THRESHOLD}%以上"
            ))

            def write_table(start_row, start_col, title, table):
                ws.cell(row=start_row, column=start_col, value=title).font = bold
                cols = list(table.columns)
                for j, c in enumerate(cols):
                    ws.cell(row=start_row + 1, column=start_col + j, value=c).font = bold
                score_cols = [j for j, c in enumerate(cols)
                              if c not in ("日付", "台番号", "末尾", "日末尾", "件数", "高設定判定",
                                           "平均差枚", "高設定率(%)", "直近日付", "曜日", "機種名")]
                for i, values in enumerate(table.itertuples(index=False)):
                    r = start_row + 2 + i
                    for j, v in enumerate(values):
                        if isinstance(v, float) and pd.isna(v):
                            v = None
                        cell = ws.cell(row=r, column=start_col + j, value=v)
                        if j in score_cols:
                            fill = TIER_TO_FILL.get(score_tier(v))
                            if fill:
                                cell.fill = fill
                return start_row + 2 + len(table)

            # 左列: 日別スコア推移 → 台番号別ランキング
            daily = tables["daily"]
            daily_end = write_table(3, 1, "【日別 平均スコア】（店の強い日）", daily)

            chart = LineChart()
            chart.title = "日別 平均スコア"
            chart.y_axis.title = "スコア"
            chart.style = 10
            chart.width = 24
            chart.height = 12
            chart.y_axis.scaling.min = 30
            chart.y_axis.scaling.max = 80
            for j in range(1, len(daily.columns)):
                chart.add_data(Reference(ws, min_col=1 + j, min_row=4, max_row=daily_end - 1), titles_from_data=True)
            chart.set_categories(Reference(ws, min_col=1, min_row=5, max_row=daily_end - 1))
            ws.add_chart(chart, f"{get_column_letter(len(daily.columns) + 2)}3")

            machines_row = max(daily_end + 2, 3 + 26)
            write_table(machines_row, 1, "【台番号別】（平均スコア順）", tables["machines"])

            # 右列: 末尾・日付末尾・曜日
            right = len(tables["machines"].columns) + 2
            r = write_table(machines_row, right, "【台番号 末尾別】", tables["tail"]) + 2
            r = write_table(r, right, "【日付 末尾別】（例: 7のつく日）", tables["day_tail"]) + 2
            write_table(r, right, "【曜日別】", tables["weekday"])

            for col in range(1, ws.max_column + 1):
                ws.column_dimensions[get_column_letter(col)].width = 12
            ws.column_dimensions["A"].width = 26
        except Exception as e:
            print(f"傾向分析シートの作成に失敗しました: {e}")

    def create_trend_chart(self, wb, df, date_label, excel_path):
        """推移グラフシートを作成する。
        日別・機種別の全台合計差枚数と平均合成確率の推移を折れ線グラフで表示。
        """
        try:
            from openpyxl.utils import get_column_letter
            
            sheet_name = "推移グラフ"
            
            # --- 既存のピボットデータを読み込む ---
            # 差枚数ピボット: {日付: {機種名: 合計差枚数}}
            existing_diff = {}
            # 合成確率ピボット: {日付: {機種名: 平均合成確率分母}}
            existing_prob = {}
            
            if sheet_name in wb.sheetnames:
                ws_old = wb[sheet_name]
                # 差枚数テーブルを探す（「日付」ヘッダーの行を見つける）
                diff_header_row = None
                prob_header_row = None
                for row in range(1, ws_old.max_row + 1):
                    cell_val = ws_old.cell(row=row, column=1).value
                    if cell_val == "日付":
                        if diff_header_row is None:
                            diff_header_row = row
                        else:
                            prob_header_row = row
                
                # 差枚数データ読み込み
                if diff_header_row:
                    # ヘッダーから機種名を取得
                    old_models = []
                    for col in range(2, ws_old.max_column + 1):
                        val = ws_old.cell(row=diff_header_row, column=col).value
                        if val and str(val).strip():
                            old_models.append(str(val))
                        else:
                            break
                    # データ行を読み込む
                    stop_row = prob_header_row - 2 if prob_header_row else ws_old.max_row + 1
                    for row in range(diff_header_row + 1, stop_row):
                        date_val = ws_old.cell(row=row, column=1).value
                        if not date_val:
                            break
                        date_str = str(date_val)
                        existing_diff[date_str] = {}
                        for i, model_name in enumerate(old_models):
                            val = ws_old.cell(row=row, column=i + 2).value
                            if val is not None and str(val).strip() != "":
                                try:
                                    val = int(float(str(val).strip().replace(",", "")))
                                except ValueError:
                                    pass
                                existing_diff[date_str][model_name] = val
                
                # 合成確率データ読み込み
                if prob_header_row:
                    old_prob_models = []
                    for col in range(2, ws_old.max_column + 1):
                        val = ws_old.cell(row=prob_header_row, column=col).value
                        if val and str(val).strip():
                            old_prob_models.append(str(val))
                        else:
                            break
                    for row in range(prob_header_row + 1, ws_old.max_row + 1):
                        date_val = ws_old.cell(row=row, column=1).value
                        if not date_val:
                            break
                        date_str = str(date_val)
                        existing_prob[date_str] = {}
                        for i, model_name in enumerate(old_prob_models):
                            val = ws_old.cell(row=row, column=i + 2).value
                            if val is not None and str(val).strip() != "":
                                try:
                                    val = float(str(val).strip().replace(",", ""))
                                except ValueError:
                                    pass
                                existing_prob[date_str][model_name] = val
                
                # 既存シートを削除
                del wb[sheet_name]
            
            # --- 今回のデータを機種別・日付別に集計 ---
            # 差枚数: 全台合計、合成確率: 全台平均（分母）
            for model in df["機種名"].unique():
                model_df = df[df["機種名"] == model]
                date = date_label
                
                # 全台の差枚数合計
                total_diff = int(model_df["差枚数"].sum())
                
                # 合成確率の平均（分母の平均を算出）
                prob_values = []
                for prob_str in model_df["合成確率"]:
                    p = parse_prob(prob_str)
                    if p:
                        prob_values.append(p)
                avg_prob = round(sum(prob_values) / len(prob_values), 1) if prob_values else None
                
                # 差枚数を格納（今回分で上書き）
                if date not in existing_diff:
                    existing_diff[date] = {}
                existing_diff[date][model] = total_diff
                
                # 合成確率を格納
                if date not in existing_prob:
                    existing_prob[date] = {}
                if avg_prob:
                    existing_prob[date][model] = avg_prob
            
            if not existing_diff:
                return
            
            # 全ての日付と機種名を取得
            all_models = sorted(set(
                m for d in existing_diff.values() for m in d.keys()
            ) | set(
                m for d in existing_prob.values() for m in d.keys()
            ))
            all_dates = sorted(set(existing_diff.keys()) | set(existing_prob.keys()), key=parse_date_label)
            
            if not all_dates or not all_models:
                return
            
            ws = wb.create_sheet(sheet_name)
            
            # === 差枚数ピボットテーブル ===
            diff_title_row = 1
            ws.cell(row=diff_title_row, column=1, value="【全台合計 差枚数の推移】")
            diff_header_row = diff_title_row + 1
            ws.cell(row=diff_header_row, column=1, value="日付")
            for i, model in enumerate(all_models):
                ws.cell(row=diff_header_row, column=i + 2, value=model)
            
            for j, date in enumerate(all_dates):
                row_idx = diff_header_row + 1 + j
                ws.cell(row=row_idx, column=1, value=date)
                for i, model in enumerate(all_models):
                    val = existing_diff.get(date, {}).get(model)
                    if val is not None and str(val).strip() != "":
                        ws.cell(row=row_idx, column=i + 2, value=val)
            
            diff_data_end_row = diff_header_row + len(all_dates)
            
            # === 合成確率ピボットテーブル ===
            prob_title_row = diff_data_end_row + 3
            ws.cell(row=prob_title_row, column=1, value="【平均合成確率（分母）の推移】")
            prob_header_row = prob_title_row + 1
            ws.cell(row=prob_header_row, column=1, value="日付")
            for i, model in enumerate(all_models):
                ws.cell(row=prob_header_row, column=i + 2, value=model)
            
            for j, date in enumerate(all_dates):
                row_idx = prob_header_row + 1 + j
                ws.cell(row=row_idx, column=1, value=date)
                for i, model in enumerate(all_models):
                    val = existing_prob.get(date, {}).get(model)
                    if val is not None and str(val).strip() != "":
                        ws.cell(row=row_idx, column=i + 2, value=val)
            
            prob_data_end_row = prob_header_row + len(all_dates)
            
            # === 累計差枚数の折れ線グラフ ===
            chart1 = LineChart()
            chart1.title = "全台合計 差枚数の推移"
            chart1.y_axis.title = "差枚数"
            chart1.x_axis.title = "日付"
            chart1.style = 10
            chart1.width = 28
            chart1.height = 15
            
            # カテゴリ（日付ラベル）
            cats = Reference(ws, min_col=1, min_row=diff_header_row + 1, max_row=diff_data_end_row)
            chart1.set_categories(cats)
            
            # 各機種のデータ系列を追加
            for i in range(len(all_models)):
                values = Reference(ws, min_col=i + 2, min_row=diff_header_row, max_row=diff_data_end_row)
                chart1.add_data(values, titles_from_data=True)
            
            # グラフをデータの右に配置
            chart_col = get_column_letter(len(all_models) + 4)
            ws.add_chart(chart1, f"{chart_col}{diff_title_row}")
            
            # === 合成確率の折れ線グラフ ===
            chart2 = LineChart()
            chart2.title = "平均合成確率（分母）の推移"
            chart2.y_axis.title = "確率分母（小さいほど高設定）"
            chart2.x_axis.title = "日付"
            chart2.style = 10
            chart2.width = 28
            chart2.height = 15
            # Y軸反転: 分母が小さい=確率が良い → 上に表示
            chart2.y_axis.scaling.orientation = "maxMin"
            
            cats2 = Reference(ws, min_col=1, min_row=prob_header_row + 1, max_row=prob_data_end_row)
            chart2.set_categories(cats2)
            
            for i in range(len(all_models)):
                values = Reference(ws, min_col=i + 2, min_row=prob_header_row, max_row=prob_data_end_row)
                chart2.add_data(values, titles_from_data=True)
            
            ws.add_chart(chart2, f"{chart_col}{prob_title_row}")
            
        except Exception as e:
            print(f"推移グラフの作成に失敗しました: {e}")

def run_tk():
    root = tk.Tk()
    MinRepoApp(root)
    root.mainloop()


if __name__ == "__main__":
    try:
        import web_app          # 新しい画面（Edge WebView2）。使えなければ従来の画面
    except Exception as e:
        print("新しい画面を開けなかったため従来の画面で起動します:", e)
        run_tk()
    else:
        web_app.main()
