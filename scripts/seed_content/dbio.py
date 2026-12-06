#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""psql 执行与 SQL 字面量拼装（开发库在 ouo-postgres 容器里，宿主机没有 psql）。"""

from __future__ import annotations

import subprocess
from typing import Any

PSQL_BASE = [
    "docker", "exec", "-i", "ouo-postgres",
    "psql", "-U", "postgres", "-d", "yj_forum",
    "-X", "-q", "-A", "-t", "-F", "|",
    "-v", "ON_ERROR_STOP=1", "--no-psqlrc",
]


def psql(sql: str, timeout: int = 600) -> tuple[int, str, str]:
    """把 SQL 文本通过 stdin 交给 psql；返回 (returncode, stdout, stderr)。"""
    proc = subprocess.run(
        PSQL_BASE + ["-f", "-"],
        input=("SET standard_conforming_strings = on;\n" + sql).encode("utf-8"),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )
    return proc.returncode, proc.stdout.decode("utf-8", "replace"), proc.stderr.decode("utf-8", "replace")


def psql_checked(sql: str, label: str = "sql") -> str:
    code, out, err = psql(sql)
    if code != 0:
        raise RuntimeError(f"[{label}] psql 执行失败（exit {code}）:\n{err.strip()}\n--- SQL 片段 ---\n{sql[:400]}")
    if err.strip():
        # psql 的 NOTICE 走 stderr，不算失败；真正异常已由 ON_ERROR_STOP 捕获
        print(f"  ⚠ psql 提示[{label}]: {err.strip().splitlines()[0]}")
    return out


def lit(value: Any) -> str:
    """SQL 字符串字面量（标准字符串：双写单引号，换行/反斜杠原样）。"""
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def jsonb(value: Any) -> str:
    import json
    return lit(json.dumps(value, ensure_ascii=False, separators=(",", ":"))) + "::jsonb"


def lit_list(values: list[Any]) -> str:
    return "(" + ", ".join(lit(v) for v in values) + ")"


def values_rows(rows: list[list[Any]]) -> str:
    return ",\n".join("(" + ", ".join(lit(v) for v in r) + ")" for r in rows)
