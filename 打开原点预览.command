#!/bin/zsh
task_preview_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
open "$task_preview_dir/preview/index.html"
