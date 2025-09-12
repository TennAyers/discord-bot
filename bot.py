import discord
from discord.ext import commands
import logging
import json
import os

logger = logging.getLogger(__name__)

# --- 設定ファイルを管理する部分 ---
SETTINGS_FILE = "settings.json"


def load_settings():
    if os.path.exists(SETTINGS_FILE):
        with open(SETTINGS_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    return {}


def save_settings(settings):
    with open(SETTINGS_FILE, 'w', encoding='utf-8') as f:
        json.dump(settings, f, indent=4)


# --- BOT本体のクラス ---
class DiscordBot(commands.Bot):

    def __init__(self):
        intents = discord.Intents.default()
        intents.message_content = True
        intents.voice_states = True

        super().__init__(command_prefix='!',
                         intents=intents,
                         help_command=None)
        self.settings = load_settings()

    async def on_ready(self):
        if self.user:
            logger.info(f"ボット '{self.user}' がログインしました")

        try:
            synced = await self.tree.sync()
            logger.info(f"{len(synced)}個のスラッシュコマンドを同期しました。")
        except Exception as e:
            logger.error(f"スラッシュコマンドの同期に失敗しました: {e}")

        activity = discord.Activity(type=discord.ActivityType.watching,
                                    name="サーバーを監視中")
        await self.change_presence(activity=activity)

    async def on_voice_state_update(self, member, before, after):
        if member.bot: return
        guild_id = str(member.guild.id)
        if guild_id not in self.settings: return

        server_settings = self.settings[guild_id]
        target_voice_channel_ids = server_settings.get("voice_channel_ids", [])
        notification_channel_id = server_settings.get(
            "notification_channel_id")

        if not target_voice_channel_ids or not notification_channel_id: return

        if after.channel and str(after.channel.id) in target_voice_channel_ids:
            if len(after.channel.members
                   ) == 1 and before.channel != after.channel:
                notification_channel = self.get_channel(
                    int(notification_channel_id))
                if notification_channel:
                    embed = discord.Embed(
                        description=f"**📞 {member.display_name} が通話を始めました**",
                        color=discord.Color.green())
                    await notification_channel.send(embed=embed)
                else:
                    logger.warning(
                        f"通知チャンネルが見つかりませんでした。ID: {notification_channel_id}")


# --- UIコンポーネント ---
class TextChannelSelect(discord.ui.Select):

    def __init__(self, channels):
        options = [
            discord.SelectOption(label=ch.name, value=str(ch.id))
            for ch in channels[:25]
        ]
        super().__init__(placeholder="通知を送るテキストチャンネルを選択...", options=options)

    async def callback(self, interaction: discord.Interaction):
        self.view.notification_channel_id = self.values[0]
        await interaction.response.defer()


class VoiceChannelSelect(discord.ui.Select):

    def __init__(self, channels):
        options = [
            discord.SelectOption(label=ch.name, value=str(ch.id))
            for ch in channels[:25]
        ]
        max_selectable = min(len(channels), 25)
        super().__init__(placeholder="監視するボイスチャンネルを複数選択できます...",
                         min_values=1,
                         max_values=max_selectable,
                         options=options)

    async def callback(self, interaction: discord.Interaction):
        self.view.voice_channel_ids = self.values
        await interaction.response.defer()


class SettingsView(discord.ui.View):

    def __init__(self, guild):
        super().__init__(timeout=180)
        self.guild = guild
        self.notification_channel_id = None
        self.voice_channel_ids = []

        text_channels = [
            ch for ch in guild.text_channels
            if ch.permissions_for(guild.me).send_messages
        ]
        voice_channels = guild.voice_channels

        self.add_item(TextChannelSelect(text_channels))
        self.add_item(VoiceChannelSelect(voice_channels))

    @discord.ui.button(label="設定を保存", style=discord.ButtonStyle.green, row=2)
    async def save_button(self, interaction: discord.Interaction,
                          button: discord.ui.Button):
        if self.notification_channel_id and self.voice_channel_ids:
            bot = interaction.client
            guild_id = str(interaction.guild.id)
            bot.settings.setdefault(guild_id, {})
            bot.settings[guild_id][
                "notification_channel_id"] = self.notification_channel_id
            bot.settings[guild_id][
                "voice_channel_ids"] = self.voice_channel_ids
            save_settings(bot.settings)

            noti_ch_name = interaction.guild.get_channel(
                int(self.notification_channel_id)).name
            vc_ch_names = [
                interaction.guild.get_channel(int(vid)).name
                for vid in self.voice_channel_ids
            ]

            embed = discord.Embed(title="✅ 設定を保存しました",
                                  color=discord.Color.green())
            embed.add_field(name="通知先チャンネル",
                            value=f"#{noti_ch_name}",
                            inline=False)
            embed.add_field(name="監視対象ボイスチャンネル",
                            value="\n".join(f"🔊 {name}"
                                            for name in vc_ch_names),
                            inline=False)

            await interaction.response.edit_message(content=None,
                                                    embed=embed,
                                                    view=None)
            self.stop()
        else:
            await interaction.response.send_message(
                "❌ 通知先チャンネルと、監視対象のボイスチャンネルを選択してください。", ephemeral=True)


# --- プレフィックスコマンドを登録するための setup 関数 ---
async def setup(bot: DiscordBot):

    @bot.command(name='settings')
    @commands.has_permissions(administrator=True)
    async def settings(ctx):
        await ctx.send("通話開始通知の設定を行います。", view=SettingsView(ctx.guild))

    bot.remove_command('help')

    @bot.command(name='help')
    async def help_command(ctx):
        embed = discord.Embed(title="🤖 BOT HELP", color=0x7289da)
        embed.add_field(name="!settings", value="通話開始の通知設定", inline=False)
        embed.add_field(name="/list", value="VC参加者リスト作成", inline=False)
        embed.add_field(name="/teams", value="チーム分け実行", inline=False)
        embed.add_field(name="/map", value="マップ抽選", inline=False)
        embed.add_field(name="/rank", value="ランク設定パネル表示", inline=False)
        await ctx.send(embed=embed)
