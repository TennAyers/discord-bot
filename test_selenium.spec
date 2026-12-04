# -*- mode: python ; coding: utf-8 -*-


a = Analysis(
    ['C:\\Users\\mori tenshin\\.gemini\\antigravity-ide\\brain\\655ff0b7-c5ad-47a5-a1f7-58d557bdcaa5\\scratch\\test_selenium.py'],
    pathex=[],
    binaries=[],
    datas=[('.venv/Lib/site-packages/selenium/webdriver/common/windows/selenium-manager.exe', 'selenium/webdriver/common/windows')],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='test_selenium',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
