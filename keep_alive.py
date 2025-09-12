from flask import Flask
from threading import Thread

# Flaskのアプリケーションを作成
app = Flask('')


@app.route('/')
def home():
    """ルートURLにアクセスがあった場合に呼ばれる関数"""
    return "Bot is alive!"


def run():
    """Webサーバーを実行する関数"""
    # Replitで適切に動作する設定
    app.run(host='0.0.0.0', port=5000)


def keep_alive():
    """Webサーバーを別スレッドで起動する関数"""
    # run関数をターゲットにして新しいスレッドを作成
    t = Thread(target=run)
    # スレッドを開始
    t.start()
