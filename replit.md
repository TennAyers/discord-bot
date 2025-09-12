# Discord Valorant Bot

## Overview

This is a fully functional Discord bot that integrates with the Valorant game API to provide gaming-related functionality within Discord servers. The bot includes voice channel management, Valorant player statistics lookup, and comprehensive error handling. The application is built with an asynchronous architecture using Discord.py for Discord integration and aiohttp for external API communications.

## Current Status
**✅ 完全に実装済み** - ボットは正常に動作しており、すべての主要機能が利用可能です。

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Bot Framework
- **Discord.py Framework**: Uses the discord.py library with the commands extension for structured command handling
- **Asynchronous Design**: Built entirely on asyncio for handling concurrent operations and API calls
- **Intent-based Permissions**: Configured with specific Discord intents for message content, voice states, and guild access

### Core Components
- **DiscordValorantBot Class**: Main bot class inheriting from commands.Bot, serving as the central orchestrator
- **ValorantAPI Class**: Dedicated API client for interacting with Riot Games' Valorant API endpoints
- **Session Management**: Uses aiohttp.ClientSession for efficient HTTP connection pooling

### API Integration
- **Riot Games API**: Integrates with multiple Valorant API endpoints including account lookup, match history, match details, and ranked information
- **Regional API Support**: Configured for Asia and Asia-Pacific regions with appropriate base URLs
- **Error Handling**: Custom RiotAPIError class for structured API error management

### Configuration Management
- **Environment Variables**: Uses dotenv for secure API key and token management
- **Logging System**: Comprehensive logging with both file and console output
- **Token Validation**: Startup validation ensures required credentials are present

### Command Structure
- **Prefix-based Commands**: Uses '!' as the command prefix for user interactions
- **Modular Command Loading**: Designed for extensible command addition through the add_commands method
- **Help System**: Custom help command implementation (disabled default help)

## External Dependencies

### APIs and Services
- **Discord API**: Primary integration for bot functionality and server interactions
- **Riot Games Valorant API**: External service for game data, player statistics, and match information
- **Asia/AP Regional Endpoints**: Specific regional API endpoints for optimal performance

### Third-party Libraries
- **discord.py**: Discord bot framework and API wrapper
- **aiohttp**: Async HTTP client for API communications
- **python-dotenv**: Environment variable management
- **asyncio**: Core async functionality (built-in Python library)

### Authentication Requirements
- **DISCORD_BOT_TOKEN**: Required environment variable for Discord bot authentication
- **RIOT_API_KEY**: Optional environment variable for Riot Games API access (with fallback handling)

### Infrastructure
- **File-based Logging**: Local log file storage (bot.log)
- **Session Persistence**: HTTP session management for efficient API communication