import discord
from discord.ext import commands
from discord import app_commands
import random
import os
import functools
import itertools
from typing import List, Optional

# --- ランク情報 ---
RANK_ROLES = {
    "アイアン1": 100,
    "アイアン2": 200,
    "アイアン3": 300,
    "ブロンズ1": 400,
    "ブロンズ2": 500,
    "ブロンズ3": 600,
    "シルバー1": 700,
    "シルバー2": 800,
    "シルバー3": 900,
    "ゴールド1": 1000,
    "ゴールド2": 1100,
    "ゴールド3": 1200,
    "プラチナ1": 1300,
    "プラチナ2": 1400,
    "プラチナ3": 1500,
    "ダイヤモンド1": 1600,
    "ダイヤモンド2": 1700,
    "ダイヤモンド3": 1800,
    "アセンダント1": 1900,
    "アセンダント2": 2000,
    "アセンダント3": 2100,
    "イモータル1": 2200,
    "イモータル2": 2300,
    "イモータル3": 2400,
    "レディアント": 2500,
    "アンランク": 0
}
RANK_CATEGORIES = {
    "アイアン": ["アイアン1", "アイアン2", "アイアン3"],
    "ブロンズ": ["ブロンズ1", "ブロンズ2", "ブロンズ3"],
    "シルバー": ["シルバー1", "シルバー2", "シルバー3"],
    "ゴールド": ["ゴールド1", "ゴールド2", "ゴールド3"],
    "プラチナ": ["プラチナ1", "プラチナ2", "プラチナ3"],
    "ダイヤモンド": ["ダイヤモンド1", "ダイヤモンド2", "ダイヤモンド3"],
    "アセンダント": ["アセンダント1", "アセンダント2", "アセンダント3"],
    "イモータル": ["イモータル1", "イモータル2", "イモータル3"],
    "レディアント": ["レディアント"]
}

# --- マップ情報 ---
MAP_LIST = {
    "アセント": "map_1.png",
    "スプリット": "map_2.png",
    "ヘイヴン": "map_3.png",
    "バインド": "map_4.png",
    "アイスボックス": "map_5.png",
    "ブリーズ": "map_6.png",
    "フラクチャー": "map_7.png",
    "パール": "map_8.png",
    "ロータス": "map_9.png",
    "サンセット": "map_10.png",
    "サンセット": "map_10.avif",
    "アビス": "map_11.avif",
    "カロード": "map_12.avif"
}


# --- UIコンポーネント ---
class TierSelect(discord.ui.Select):

    def __init__(self, rank_category: str):
        self.rank_category = rank_category
        options = [
            discord.SelectOption(label=tier)
            for tier in RANK_CATEGORIES[rank_category]
        ]
        super().__init__(placeholder=f"{rank_category}のティアを選択...",
                         options=options)

    async def callback(self, interaction: discord.Interaction):
        await interaction.response.defer(ephemeral=True, thinking=True)
        selected_role_name = self.values[0]
        member = interaction.user
        guild = interaction.guild
        roles_to_remove = [
            role for role in member.roles if role.name in RANK_ROLES
        ]
        if roles_to_remove:
            try:
                await member.remove_roles(*roles_to_remove,
                                          reason="新しいランクに変更するため")
            except discord.Forbidden:
                return await interaction.followup.send(
                    "❌ BOTにあなたのロールを変更する権限がありません。")
        role_to_add = discord.utils.get(guild.roles, name=selected_role_name)
        if not role_to_add:
            try:
                role_to_add = await guild.create_role(
                    name=selected_role_name,
                    permissions=discord.Permissions.none(),
                    mentionable=True)
            except discord.Forbidden:
                return await interaction.followup.send(
                    "❌ BOTにロールを作成する権限がありません。")
        try:
            await member.add_roles(role_to_add, reason="ランク設定コマンドによる付与")
            await interaction.followup.send(
                f"✅ あなたのランクを「{selected_role_name}」に設定しました！")
        except discord.Forbidden:
            await interaction.followup.send("❌ BOTにあなたへロールを付与する権限がありません。")


class RankRoleView(discord.ui.View):

    def __init__(self):
        super().__init__(timeout=None)

    async def rank_button_callback(self, interaction: discord.Interaction,
                                   rank_category: str):
        view = discord.ui.View(timeout=60)
        view.add_item(TierSelect(rank_category))
        await interaction.response.send_message("下のプルダウンから詳細なランクを選択してください。",
                                                view=view,
                                                ephemeral=True)

    @classmethod
    def create(cls):
        view = cls()
        row = 0
        for i, category_name in enumerate(RANK_CATEGORIES.keys()):
            if i % 4 == 0 and i != 0: row += 1
            button = discord.ui.Button(
                label=category_name,
                style=discord.ButtonStyle.secondary,
                custom_id=f"rank_button_{category_name}",
                row=row)
            button.callback = functools.partial(view.rank_button_callback,
                                                rank_category=category_name)
            view.add_item(button)
        return view


class MapView(discord.ui.View):

    def __init__(self):
        super().__init__(timeout=300)
        self.banned_maps = []
        self._update_ban_select()

    def _update_embed(self) -> discord.Embed:
        embed = discord.Embed(title="🗺️ VALORANT マップ抽選",
                              color=discord.Color.dark_teal())
        available_maps = [
            m for m in MAP_LIST.keys() if m not in self.banned_maps
        ]
        available_text = "\n".join(
            f"✅ {m}" for m in available_maps) if available_maps else "なし"
        banned_text = "\n".join(
            f"🚫 {m}" for m in self.banned_maps) if self.banned_maps else "なし"
        embed.add_field(name="抽選対象マップ", value=available_text, inline=True)
        embed.add_field(name="BAN済みマップ", value=banned_text, inline=True)
        embed.set_footer(text="下のプルダウンからBANしたいマップを選択してください。")
        return embed

    def _update_ban_select(self):
        for item in self.children:
            if isinstance(item, discord.ui.Select): self.remove_item(item)
        options = [
            discord.SelectOption(label=map_name)
            for map_name in MAP_LIST.keys() if map_name not in self.banned_maps
        ]
        if not options: return
        max_selectable = min(len(options), 25)
        ban_select = discord.ui.Select(placeholder="BANするマップを選択...",
                                       options=options,
                                       max_values=max_selectable)
        ban_select.callback = self.on_ban_select
        self.add_item(ban_select)

    async def on_ban_select(self, interaction: discord.Interaction):
        for selected_map in interaction.data['values']:
            if selected_map not in self.banned_maps:
                self.banned_maps.append(selected_map)
        self._update_ban_select()
        await interaction.response.edit_message(embed=self._update_embed(),
                                                view=self)

    @discord.ui.button(label="抽選実行！", style=discord.ButtonStyle.green, row=1)
    async def draw_button(self, interaction: discord.Interaction,
                          button: discord.ui.Button):
        available_maps = [
            m for m in MAP_LIST.keys() if m not in self.banned_maps
        ]
        if not available_maps:
            return await interaction.response.send_message("❌ 抽選できるマップがありません！",
                                                           ephemeral=True)
        chosen_map = random.choice(available_maps)
        image_file_name = MAP_LIST[chosen_map]
        image_path = os.path.join("images", image_file_name)
        if not os.path.exists(image_path):
            return await interaction.response.send_message(
                f"⚠️ 画像ファイルが見つかりません: {image_path}", ephemeral=True)
        file = discord.File(image_path, filename=image_file_name)
        embed = discord.Embed(title="🎉 マップ抽選結果！ 🎉",
                              description=f"**選ばれたマップは...**\n# {chosen_map}",
                              color=discord.Color.gold())
        embed.set_image(url=f"attachment://{image_file_name}")
        for item in self.children:
            item.disabled = True
        await interaction.response.edit_message(embed=embed,
                                                view=self,
                                                attachments=[file])
        self.stop()

    @discord.ui.button(label="BANリセット", style=discord.ButtonStyle.gray, row=1)
    async def reset_button(self, interaction: discord.Interaction,
                           button: discord.ui.Button):
        self.banned_maps = []
        self._update_ban_select()
        await interaction.response.edit_message(embed=self._update_embed(),
                                                view=self)


# --- Cog本体のクラス ---
class ValorantCog(commands.Cog):

    def __init__(self, bot: commands.Bot):
        self.bot = bot
        self.lobbies = {}
        self.bot.add_view(RankRoleView.create())

    def get_player_rank(self, member: discord.Member) -> tuple[int, str]:
        highest_rank_value = -1
        highest_rank_name = "アンランク"
        for role in member.roles:
            if role.name in RANK_ROLES and RANK_ROLES[
                    role.name] > highest_rank_value:
                highest_rank_value = RANK_ROLES[role.name]
                highest_rank_name = role.name
        return (highest_rank_value if highest_rank_value != -1 else 0,
                highest_rank_name)

    @app_commands.command(name="list", description="VCの参加者リストを表示し、ロビーを作成します。")
    async def list_players(self, interaction: discord.Interaction):
        if not interaction.user.voice or not interaction.user.voice.channel:
            return await interaction.response.send_message("❌ まずVCに参加してください。",
                                                           ephemeral=True)
        players = [
            m for m in interaction.user.voice.channel.members if not m.bot
        ]
        if not players:
            return await interaction.response.send_message("❌ VCに誰もいません。",
                                                           ephemeral=True)
        self.lobbies[interaction.guild.id] = {
            "players": players,
            "spectator": None,
            "combinations": []
        }
        embed = discord.Embed(
            title="👥 参加者リスト",
            color=discord.Color.blue(),
            description="\n".join([
                f"**{i}.** {p.display_name} ({self.get_player_rank(p)[1]})"
                for i, p in enumerate(players, 1)
            ]))
        embed.set_footer(text=f"合計: {len(players)}人 | 次に /teams を実行してください。")
        await interaction.response.send_message(embed=embed)

    @app_commands.command(name="teams", description="参加者をランクに基づいて2チームに分けます。")
    @app_commands.describe(exclude_number="除外したい参加者の番号",
                           pattern_number="表示したいチーム分けパターンの番号")
    async def make_teams(self,
                         interaction: discord.Interaction,
                         exclude_number: int = None,
                         pattern_number: int = None):
        guild_id = interaction.guild.id
        if pattern_number is not None:
            if guild_id not in self.lobbies or not self.lobbies[guild_id].get(
                    "combinations"):
                return await interaction.response.send_message(
                    "❌ パターンを表示するには、先に`/list`と`/teams`で計算を実行してください。",
                    ephemeral=True)
            lobby = self.lobbies[guild_id]
            if not (1 <= pattern_number <= len(lobby["combinations"])):
                return await interaction.response.send_message(
                    "❌ 無効なパターン番号です。", ephemeral=True)
            combo = lobby["combinations"][pattern_number - 1]
            embed = discord.Embed(
                title=f"⚔️ チーム分け結果 (パターン {pattern_number}) ⚔️",
                color=0xff4655,
                description=f"**スコア差: {combo['score_diff']}**")
            embed.add_field(name="アタッカー側",
                            value="\n".join([
                                f"`{p['member'].display_name}`"
                                for p in combo["team_a"]
                            ]),
                            inline=True)
            embed.add_field(name="ディフェンダー側",
                            value="\n".join([
                                f"`{p['member'].display_name}`"
                                for p in combo["team_b"]
                            ]),
                            inline=True)
            if lobby.get("spectator"):
                embed.add_field(name="👁️ 観戦者",
                                value=lobby["spectator"].display_name,
                                inline=False)
            await interaction.response.send_message(embed=embed)
            del self.lobbies[guild_id]
            return

        players = []
        spectator = None
        if guild_id in self.lobbies:
            players = self.lobbies[guild_id]["players"][:]
            if exclude_number is not None:
                if 1 <= exclude_number <= len(players):
                    spectator = players.pop(exclude_number - 1)
                    self.lobbies[guild_id]["spectator"] = spectator
                else:
                    return await interaction.response.send_message(
                        "❌ 無効な番号です。", ephemeral=True)
        else:
            if exclude_number is not None:
                return await interaction.response.send_message(
                    "❌ 番号指定での除外には`/list`の実行が必要です。", ephemeral=True)
            if not interaction.user.voice or not interaction.user.voice.channel:
                return await interaction.response.send_message(
                    "❌ `/list`を先に実行するか、VCに参加してください。", ephemeral=True)
            vc_players = [
                m for m in interaction.user.voice.channel.members if not m.bot
            ]
            if not (2 <= len(vc_players) <= 10 and len(vc_players) % 2 == 0):
                return await interaction.response.send_message(
                    f"❌ 直接実行はVC人数が10人以下の偶数の場合のみです。(現在{len(vc_players)}人)",
                    ephemeral=True)
            players = vc_players
            self.lobbies[guild_id] = {
                "players": players,
                "spectator": None,
                "combinations": []
            }

        await interaction.response.defer()
        ranked_players = [{
            "member": p,
            "rank": self.get_player_rank(p)[0]
        } for p in players]

        if len(players) == 10:
            total_score = sum(p["rank"] for p in ranked_players)
            min_diff = float('inf')
            best_combinations = []
            for team_a_indices in itertools.combinations(range(10), 5):
                team_a_score = sum(ranked_players[i]["rank"]
                                   for i in team_a_indices)
                score_diff = abs(total_score - 2 * team_a_score)
                if score_diff < min_diff:
                    min_diff = score_diff
                    best_combinations = [team_a_indices]
                elif score_diff == min_diff:
                    best_combinations.append(team_a_indices)

            lobby = self.lobbies[guild_id]
            lobby["combinations"] = []
            for indices in best_combinations:
                team_a = [ranked_players[i] for i in indices]
                team_b = [
                    ranked_players[i] for i in range(10) if i not in indices
                ]
                lobby["combinations"].append({
                    "team_a": team_a,
                    "team_b": team_b,
                    "score_diff": min_diff
                })

            embed = discord.Embed(title="🔍 チーム分け計算完了",
                                  color=discord.Color.green())
            embed.description = f"スコア差 **{min_diff}** となる最適なチーム分けが **{len(best_combinations)}** 通り見つかりました。"
            embed.add_field(name="コマンド例",
                            value="`/teams pattern_number:1` で結果を表示してください。")
            await interaction.followup.send(embed=embed)
        else:
            ranked_players.sort(key=lambda x: x["rank"], reverse=True)
            team_a, team_b, score_a, score_b = [], [], 0, 0
            for p_data in ranked_players:
                if score_a <= score_b:
                    team_a.append(p_data)
                    score_a += p_data["rank"]
                else:
                    team_b.append(p_data)
                    score_b += p_data["rank"]
            embed = discord.Embed(
                title="⚔️ チーム分け結果 ⚔️",
                color=0xff4655,
                description=f"**スコア差: {abs(score_a - score_b)}**")
            embed.add_field(name="アタッカー側",
                            value="\n".join([
                                f"`{p['member'].display_name}`" for p in team_a
                            ]),
                            inline=True)
            embed.add_field(name="ディフェンダー側",
                            value="\n".join([
                                f"`{p['member'].display_name}`" for p in team_b
                            ]),
                            inline=True)
            if spectator:
                embed.add_field(name="👁️ 観戦者",
                                value=spectator.display_name,
                                inline=False)
            await interaction.followup.send(embed=embed)
            del self.lobbies[guild_id]

    @app_commands.command(name="map",
                          description="VALORANTのマップ抽選するためのパネルを表示します。")
    async def map_draw(self, interaction: discord.Interaction):
        await interaction.response.send_message(
            embed=MapView()._update_embed(), view=MapView())

    @app_commands.command(
        name="rank", description="自分にランクのロールを付与するためのパネルを表示します。(管理者のみ設置可能)")
    @app_commands.checks.has_permissions(manage_roles=True)
    async def rank_set_panel(self, interaction: discord.Interaction):
        embed = discord.Embed(title="💎 ランク設定",
                              description="下のボタンから自分のランクを選択してください。",
                              color=discord.Color.purple())
        await interaction.response.send_message(embed=embed,
                                                view=RankRoleView.create())


async def setup(bot: commands.Bot):
    await bot.add_cog(ValorantCog(bot))
