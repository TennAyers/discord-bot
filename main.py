import asyncio
import logging
import os
from dotenv import load_dotenv
from bot import DiscordBot, setup as bot_prefix_setup
from keep_alive import keep_alive  # --- ▼▼▼ この行を追加 ▼▼▼ ---

# (logging設定などは変更なし)
load_dotenv()
logging.basicConfig(level=logging.INFO,
                    format='%(asctime)s [%(levelname)s] %(name)s: %(message)s',
                    handlers=[
                        logging.FileHandler('bot.log', encoding='utf-8'),
                        logging.StreamHandler()
                    ])
logger = logging.getLogger(__name__)
VALORANT_COG_PATH = 'valorant'


async def main():
    token = os.getenv('DISCORD_BOT_TOKEN')
    if not token:
        logger.error("DISCORD_BOT_TOKEN が環境変数に設定されていません。")
        return

    bot = DiscordBot()
    await bot_prefix_setup(bot)
    logger.info("✅ プレフィックスコマンドを登録しました。")

    try:
        await bot.load_extension(VALORANT_COG_PATH)
        logger.info(f"✅ Cog '{VALORANT_COG_PATH}' の読み込みに成功しました。")
    except Exception as e:
        logger.error(f"❌ Cog '{VALORANT_COG_PATH}' の読み込みに失敗しました: {e}")

    # --- ▼▼▼ この行を追加 ▼▼▼ ---
    keep_alive()  # Webサーバーを起動
    logger.info("✅ Keep-aliveサーバーを起動しました。")

    await bot.start(token)


if __name__ == "__main__":
    if os.name == 'nt':
        asyncio.set_event_loop_policy(asyncio.WindowsProactorEventLoopPolicy())

    asyncio.run(main())
