"""Гибридный роутер AKCO: простые команды → локальная Ollama, сложные → облачный провайдер.

Простые команды (такие как «открой приложение», «покажи диск», «сохрани заметку»,
«погода», «найди файл») выполняются локально через Ollama без API-ключа.
Сложные задачи (рассуждения, творческое письмо, анализ, перевод) уходят в
облачный провайдер по ключу пользователя (OpenAI / Claude / Gemini).

Режим включается переменной окружения AKCO_HYBRID_ROUTER=true.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from app.llm.base import ModelVendor

# Ключевые слова простых команд (выполняются локально через Ollama).
SIMPLE_KEYWORDS: tuple[str, ...] = (
    # Открытие приложений и ссылок
    "открой", "закрой", "запусти", "выключи",
    # Файлы и папки
    "найди файл", "покажи файл", "прочитай файл", "сохрани заметку",
    "покажи диск", "место на диске", "сколько места",
    # Погода и справочная информация
    "погода", "какая погода", "время", "который час",
    "кто такой", "что такое", "определение",
    # Системные действия
    "перемести в корзину", "удали файл", "измени файл",
    "перезагрузи", "выключи компьютер",
)

# Ключевые слова сложных задач (выполняются в облаке по ключу пользователя).
COMPLEX_KEYWORDS: tuple[str, ...] = (
    # Рассуждения и анализ
    "объясни", "рассуди", "проанализируй", "сравни", "оцени",
    # Творчество и генерация
    "напиши", "сочини", "придумай", "напиши код", "напиши скрипт",
    "эссе", "статья", "пост", "письмо",
    # Перевод и суммаризация
    "переведи", "кратко", "суммаризируй", "реферат",
    # Программирование и техзадание
    "программи", "разработай", "создай приложение", "техзадание",
    # Общие сложные вопросы
    "почему", "как сделать", "как работает", "стратегия", "план",
)


@dataclass
class RouteDecision:
    vendor: ModelVendor
    reason: str
    is_local: bool


def classify(text: str) -> str:
    """Классифицирует текст пользователя как 'simple' или 'complex'.

    Простая эвристика на ключевых словах. Возвращает 'simple' для локальных
    команд и 'complex' для облачных задач.
    """
    lower = text.lower().strip()

    # Простые команды имеют приоритет — они чаще и точнее совпадают.
    for kw in SIMPLE_KEYWORDS:
        if kw in lower:
            return "simple"

    # Сложные задачи — второе по приоритету.
    for kw in COMPLEX_KEYWORDS:
        if kw in lower:
            return "complex"

    # По умолчанию считаем задачу сложной (безопаснее отправить в облако,
    # если есть ключ, чем выполнить локально модели, которая может ошибиться).
    return "complex"


def route(
    text: str,
    vendor: ModelVendor,
    ollama_available: bool,
    api_key: Optional[str],
) -> RouteDecision:
    """Возвращает решение о маршрутизации для текста пользователя.

    Args:
        text: Текст запроса пользователя.
        vendor: Текущий провайдер из настроек (из AKCO_VENDOR или configure).
        ollama_available: Доступна ли локальная Ollama.
        api_key: API-ключ пользователя (может быть None).

    Returns:
        RouteDecision с выбранным провайдером и причиной.
    """
    classification = classify(text)

    # Если пользователь явно выбрал облачного провайдера — уважаем выбор.
    if vendor != ModelVendor.OLLAMA and api_key:
        return RouteDecision(
            vendor=vendor,
            reason=f"Пользователь явно выбрал облачного провайдера: {vendor.value}",
            is_local=False,
        )

    # Простая команда → локальная Ollama (если доступна).
    if classification == "simple" and ollama_available:
        return RouteDecision(
            vendor=ModelVendor.OLLAMA,
            reason="Простая команда, выполняется локально через Ollama",
            is_local=True,
        )

    # Сложная задача → облако (если есть ключ).
    if classification == "complex" and api_key:
        return RouteDecision(
            vendor=vendor if vendor != ModelVendor.OLLAMA else ModelVendor.OPENAI,
            reason="Сложная задача, выполняется в облаке по ключу пользователя",
            is_local=False,
        )

    # Fallback: если Ollama доступна — используем её для всего.
    if ollama_available:
        return RouteDecision(
            vendor=ModelVendor.OLLAMA,
            reason="Fallback: Ollama доступна, используется для всех запросов",
            is_local=True,
        )

    # Если есть облачный ключ — используем облако.
    if api_key and vendor != ModelVendor.OLLAMA:
        return RouteDecision(
            vendor=vendor,
            reason="Fallback: облачный провайдер по ключу пользователя",
            is_local=False,
        )

    # Ничего не доступно.
    return RouteDecision(
        vendor=vendor,
        reason="Нет доступных провайдеров (Ollama недоступен, ключ не задан)",
        is_local=False,
    )
