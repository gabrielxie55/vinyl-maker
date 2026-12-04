#!/bin/bash
# 发布到 GitHub Pages：main 分支放源码，gh-pages 分支只放 site/ 里的网页，推送后一两分钟线上就更新
set -e
cd "$(dirname "$0")/.."
# 用 gh 的登录推送（不改全局 git 设置）
git() { command git -c credential.helper= -c credential.helper='!gh auth git-credential' "$@"; }
git push origin main
git push --force origin "$(git subtree split --prefix site main)":refs/heads/gh-pages
echo "已发布：https://gabrielxie55.github.io/vinyl-maker/"
