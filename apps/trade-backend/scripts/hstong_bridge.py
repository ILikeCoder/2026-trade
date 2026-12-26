#!/usr/bin/env python3
"""
华盛证券（华盛通 Valuable Capital）量化 OpenAPI 本地 Gateway + Python 桥接服务

支持两种运行方式：
1. NestJS 按需子进程直调（默认，无需手动常驻）：
   python3 hstong_bridge.py status
   python3 hstong_bridge.py sync --start 2025-01-01 --end 2026-12-31 --market ALL
   python3 hstong_bridge.py positions

2. 独立本地 HTTP 桥接微服务（可选，配置 HSTONG_BRIDGE_URL=http://127.0.0.1:8766）：
   python3 hstong_bridge.py serve --host 127.0.0.1 --port 8766

环境变量（可在 apps/trade-backend/.env 中配置）：
- HSTONG_GATEWAY_HOST: 本地 OpenAPI Gateway 地址（默认 127.0.0.1）
- HSTONG_GATEWAY_PORT: 本地 OpenAPI Gateway 端口（默认 11111）
- HSTONG_ACCOUNT: 华盛证券交易账号
- HSTONG_PASSWORD: 交易密码（或使用 HSTONG_TOKEN）
- HSTONG_TOKEN: HTTP 登录获取的授权 Token（可选）
- HSTONG_RSA_PRIVATE_KEY_PATH: 开发者 RSA 私钥文件路径（可选）
- HSTONG_SDK_PATH: 华盛官方下载的 Python SDK 目录路径（可选，若未全局 pip 安装）
"""

from __future__ import annotations

import argparse
import importlib
import json
import os
import socket
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse


def _check_gateway_tcp(host: str, port: int, timeout: float = 1.2) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _load_hstong_sdk():
    sdk_path = os.environ.get("HSTONG_SDK_PATH", "").strip()
    if sdk_path and os.path.isdir(sdk_path) and sdk_path not in sys.path:
        sys.path.insert(0, sdk_path)

    for candidate in ("hstong", "hs_quant", "hs_openapi", "openapi_client"):
        try:
            mod = importlib.import_module(candidate)
            return mod, candidate
        except ImportError:
            continue
    return None, None


def _check_device_bind() -> bool:
    try:
        importlib.import_module("hsbind")
        return True
    except ImportError:
        return False


def get_status() -> dict:
    host = os.environ.get("HSTONG_GATEWAY_HOST", "127.0.0.1").strip() or "127.0.0.1"
    port = int(os.environ.get("HSTONG_GATEWAY_PORT", "11111").strip() or "11111")
    account = os.environ.get("HSTONG_ACCOUNT", "").strip()
    token_or_pwd = bool(
        os.environ.get("HSTONG_TOKEN", "").strip()
        or os.environ.get("HSTONG_PASSWORD", "").strip()
    )

    gateway_up = _check_gateway_tcp(host, port)
    sdk_mod, sdk_name = _load_hstong_sdk()
    device_bind_installed = _check_device_bind()
    configured = bool(account and token_or_pwd)

    masked = (
        f"{account[:2]}***{account[-2:]}"
        if len(account) > 4
        else (account if account else None)
    )

    if not configured:
        msg = (
            f"未配置华盛账号凭证（需配置 HSTONG_ACCOUNT 与 HSTONG_PASSWORD/HSTONG_TOKEN，"
            f"并启动华盛本地 Gateway {host}:{port}）"
        )
    elif not gateway_up:
        msg = (
            f"已配置账号 {masked}，但本地 OpenAPI Gateway ({host}:{port}) 未连接/未启动"
        )
    elif sdk_mod is None:
        msg = f"Gateway ({host}:{port}) 已连通，请配置 HSTONG_SDK_PATH 指向华盛官方 Python SDK 目录"
    else:
        msg = f"华盛本地 Gateway ({host}:{port}) 与 Python SDK ({sdk_name}) 就绪"

    return {
        "ok": True,
        "broker": "HSTONG",
        "configured": configured,
        "gatewayHost": host,
        "gatewayPort": port,
        "gatewayReachable": gateway_up,
        "sdkLoaded": sdk_mod is not None,
        "sdkModule": sdk_name,
        "deviceBindInstalled": device_bind_installed,
        "accountMasked": masked,
        "message": msg,
    }


def _normalize_deliver_record(item: dict, exchange_type: str) -> dict | None:
    """
    将华盛 TradeQueryHistoryDeliverList (msgType=25) / 历史成交记录标准化为统一 JSON
    exchange_type: 'K' -> HK, 'P' -> US
    """
    market = "HK" if exchange_type == "K" else "US"
    raw_sym = (
        str(
            item.get("stockCode")
            or item.get("symbol")
            or item.get("securityCode")
            or ""
        )
        .strip()
        .upper()
    )
    if not raw_sym:
        return None

    qty = float(
        item.get("businessAmount")
        or item.get("filledQty")
        or item.get("executedQuantity")
        or item.get("quantity")
        or 0
    )
    if qty <= 0:
        return None

    price = float(
        item.get("businessPrice") or item.get("filledPrice") or item.get("price") or 0
    )
    raw_side = str(
        item.get("entrustBs") or item.get("side") or item.get("direction") or "1"
    ).upper()
    side = "SELL" if raw_side in ("2", "S", "SELL") else "BUY"

    if market == "HK" and raw_sym.isdigit():
        norm_sym = f"{int(raw_sym)}.HK"
    elif "." in raw_sym:
        norm_sym = raw_sym
    else:
        norm_sym = f"{raw_sym}.{market}"

    order_id = str(
        item.get("entrustNo")
        or item.get("serialNo")
        or item.get("orderId")
        or item.get("deliverId")
        or f"{norm_sym}_{item.get('businessTime', '')}"
    )

    # 汇总华盛交割单各项费用（佣金、平台费、印花税、交收费、交易征费、证监会费等）
    fee_fields = [
        ("Commission", "佣金", item.get("commission") or item.get("fare0")),
        ("StampDuty", "印花税", item.get("stampDuty") or item.get("fare1")),
        ("TradingFee", "交易费", item.get("tradingFee") or item.get("fare2")),
        (
            "ClearingFee",
            "交收费",
            item.get("clearingFee") or item.get("settlementFee") or item.get("fare3"),
        ),
        ("PlatformFee", "平台使用费", item.get("platformFee") or item.get("farex")),
        (
            "TransactionLevy",
            "交易征费",
            item.get("transactionLevy") or item.get("fare4"),
        ),
        ("SECFee", "证监会规费", item.get("secFee") or item.get("otherFee")),
    ]
    fees = []
    fee_total = 0.0
    for code, name, val in fee_fields:
        if val is not None:
            amt = round(abs(float(val)), 4)
            if amt > 0:
                fees.append({"code": code, "name": name, "amount": amt})
                fee_total += amt

    if fee_total == 0 and item.get("totalFee"):
        fee_total = round(abs(float(item["totalFee"])), 2)

    amount = float(item.get("businessBalance") or item.get("amount") or (price * qty))
    raw_time = str(
        item.get("businessTime")
        or item.get("tradeTime")
        or item.get("businessDate")
        or datetime.now(timezone.utc).isoformat()
    )

    return {
        "orderId": order_id,
        "market": market,
        "symbol": norm_sym,
        "stockName": str(item.get("stockName") or item.get("securityName") or norm_sym),
        "side": side,
        "currency": str(
            item.get("moneyType")
            or item.get("currency")
            or ("HKD" if market == "HK" else "USD")
        ),
        "quantity": qty if side == "BUY" else -qty,
        "price": round(price, 4),
        "amount": round(abs(amount), 2),
        "feeTotal": round(fee_total, 2),
        "fees": fees,
        "orderType": str(item.get("entrustProp") or item.get("orderType") or "LO"),
        "tradeTime": raw_time,
    }


def _create_sdk_trade_client(sdk_mod, host: str, port: int):
    account = os.environ.get("HSTONG_ACCOUNT", "").strip()
    password = os.environ.get("HSTONG_PASSWORD", "").strip()
    token = os.environ.get("HSTONG_TOKEN", "").strip()
    rsa_key_path = os.environ.get("HSTONG_RSA_PRIVATE_KEY_PATH", "").strip()

    for cls_name in ("TradeContext", "TrdContext", "HsTradeClient", "OpenApiClient"):
        cls = getattr(sdk_mod, cls_name, None)
        if cls is not None:
            ctx = cls(host=host, port=port)
            if hasattr(ctx, "login"):
                ctx.login(
                    account=account,
                    password=password,
                    token=token or None,
                    rsa_private_key_path=rsa_key_path or None,
                )
            return ctx
    raise RuntimeError(
        "未在 HSTONG_SDK_PATH 模块中找到 TradeContext / HsTradeClient 类，请确认华盛官方 Python SDK 版本"
    )


def sync_data(start_date: str, end_date: str, market: str = "ALL") -> dict:
    st = get_status()
    if not st["configured"]:
        return {
            "ok": False,
            "errorCode": "NOT_CONFIGURED",
            "message": st["message"],
        }
    if not st["gatewayReachable"]:
        return {
            "ok": False,
            "errorCode": "GATEWAY_UNREACHABLE",
            "message": st["message"],
        }

    sdk_mod, _ = _load_hstong_sdk()
    if sdk_mod is None:
        return {
            "ok": False,
            "errorCode": "SDK_NOT_FOUND",
            "message": st["message"],
        }

    ctx = _create_sdk_trade_client(sdk_mod, st["gatewayHost"], st["gatewayPort"])
    try:
        exchanges = (
            [("K", "HK"), ("P", "US")]
            if market == "ALL"
            else ([("K", "HK")] if market == "HK" else [("P", "US")])
        )
        orders = []
        for ex_code, _mkt in exchanges:
            # TradeQueryHistoryDeliverListRequest (RequestMsgType = 25) 分页拉取历史交割单
            page_param = ""
            query_count = 200
            while True:
                if hasattr(ctx, "query_history_deliver_list"):
                    batch = ctx.query_history_deliver_list(
                        exchange_type=ex_code,
                        start_date=start_date.replace("-", ""),
                        end_date=end_date.replace("-", ""),
                        query_count=query_count,
                        query_param_str=page_param,
                    )
                elif hasattr(ctx, "get_history_orders"):
                    batch = ctx.get_history_orders(
                        exchange_type=ex_code,
                        start_date=start_date,
                        end_date=end_date,
                    )
                else:
                    raise RuntimeError(
                        "华盛 SDK 实例缺少 query_history_deliver_list / get_history_orders 方法"
                    )

                rows = (
                    batch.get("items", batch)
                    if isinstance(batch, dict)
                    else list(batch or [])
                )
                for r in rows:
                    rec = r if isinstance(r, dict) else getattr(r, "__dict__", {})
                    norm = _normalize_deliver_record(rec, ex_code)
                    if norm:
                        orders.append(norm)

                next_param = (
                    batch.get("queryParamStr", "") if isinstance(batch, dict) else ""
                )
                if (
                    not rows
                    or len(rows) < query_count
                    or not next_param
                    or next_param == page_param
                ):
                    break
                page_param = next_param

        cash_flows = []
        if hasattr(ctx, "query_fund_flow_list"):
            raw_flows = ctx.query_fund_flow_list(
                start_date=start_date.replace("-", ""),
                end_date=end_date.replace("-", ""),
            )
            cash_flows = list(raw_flows or [])

        return {
            "ok": True,
            "orders": orders,
            "cashFlows": cash_flows,
        }
    finally:
        if hasattr(ctx, "close"):
            ctx.close()


def query_positions() -> dict:
    st = get_status()
    if not st["configured"] or not st["gatewayReachable"]:
        return {
            "ok": False,
            "errorCode": "NOT_READY",
            "message": st["message"],
        }
    sdk_mod, _ = _load_hstong_sdk()
    if sdk_mod is None:
        return {
            "ok": False,
            "errorCode": "SDK_NOT_FOUND",
            "message": st["message"],
        }

    ctx = _create_sdk_trade_client(sdk_mod, st["gatewayHost"], st["gatewayPort"])
    try:
        positions = []
        for ex_code, mkt in (("K", "HK"), ("P", "US")):
            raw_list = (
                ctx.query_positions(exchange_type=ex_code)
                if hasattr(ctx, "query_positions")
                else ctx.get_positions(exchange_type=ex_code)
            )
            for p in list(raw_list or []):
                rec = p if isinstance(p, dict) else getattr(p, "__dict__", {})
                qty = float(
                    rec.get("currentAmount")
                    or rec.get("enableAmount")
                    or rec.get("quantity")
                    or 0
                )
                if qty == 0:
                    continue
                code = (
                    str(rec.get("stockCode") or rec.get("symbol") or "").strip().upper()
                )
                sym = (
                    f"{int(code)}.HK"
                    if (mkt == "HK" and code.isdigit())
                    else (code if "." in code else f"{code}.{mkt}")
                )
                positions.append(
                    {
                        "symbol": sym,
                        "stockName": str(rec.get("stockName") or sym),
                        "market": mkt,
                        "quantity": qty,
                        "costPrice": float(rec.get("costPrice") or 0),
                        "currency": "HKD" if mkt == "HK" else "USD",
                    }
                )
        return {"ok": True, "positions": positions}
    finally:
        if hasattr(ctx, "close"):
            ctx.close()


class BridgeHandler(BaseHTTPRequestHandler):
    def _send_json(self, status_code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write("[hstong-bridge] " + (fmt % args) + "\n")

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        try:
            if parsed.path in ("/health", "/status"):
                self._send_json(200, get_status())
            elif parsed.path == "/sync":
                start = qs.get("startAt", ["2025-01-01"])[0]
                end = qs.get("endAt", [datetime.now().strftime("%Y-%m-%d")])[0]
                market = qs.get("market", ["ALL"])[0]
                res = sync_data(start, end, market)
                self._send_json(200 if res.get("ok") else 400, res)
            elif parsed.path == "/positions":
                res = query_positions()
                self._send_json(200 if res.get("ok") else 400, res)
            else:
                self._send_json(404, {"ok": False, "message": "Not Found"})
        except Exception as exc:  # noqa: BLE001
            self._send_json(500, {"ok": False, "message": str(exc)})


def main():
    parser = argparse.ArgumentParser(
        description="华盛量化 OpenAPI 本地 Gateway Python 桥接服务"
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("status", help="检查华盛 Gateway 连通性与 SDK/账号配置状态")

    p_sync = sub.add_parser("sync", help="从本地 Gateway 拉取历史成交与资金流水")
    p_sync.add_argument("--start", default="2025-01-01")
    p_sync.add_argument("--end", default=datetime.now().strftime("%Y-%m-%d"))
    p_sync.add_argument("--market", default="ALL", choices=["ALL", "US", "HK"])

    sub.add_parser("positions", help="从本地 Gateway 拉取实时持仓用于对账")

    p_serve = sub.add_parser("serve", help="作为常驻 HTTP 微服务启动桥接器")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8766)

    args = parser.parse_args()
    if args.cmd == "status":
        print(json.dumps(get_status(), ensure_ascii=False))
    elif args.cmd == "sync":
        print(
            json.dumps(sync_data(args.start, args.end, args.market), ensure_ascii=False)
        )
    elif args.cmd == "positions":
        print(json.dumps(query_positions(), ensure_ascii=False))
    elif args.cmd == "serve":
        server = HTTPServer((args.host, args.port), BridgeHandler)
        sys.stderr.write(
            f"[hstong-bridge] Listening on http://{args.host}:{args.port}\n"
        )
        server.serve_forever()


if __name__ == "__main__":
    main()
