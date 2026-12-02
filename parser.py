"""
parser.py — Супер-парсер расписания с дисковым кэшем! 🕵️‍♂️

Сервер колледжа иногда отвечает по 20 секунд, поэтому наш парсер:
1. Имеет увеличенный таймаут (60 сек).
2. Использует заголовок User-Agent (как настоящий браузер).
3. Сохраняет ответы на диск в папку cache/ — благодаря этому сайт открывается
   МГНОВЕННО (за доли секунды), а не ждёт каждый раз по полминуты!
"""

import os
import re
import json
import time
import sys
from datetime import datetime, date
from typing import List, Dict, Any
import httpx
from bs4 import BeautifulSoup

# Настройка Windows консоли для нормального вывода русского текста
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

BASE_URL = "https://mmpkmlz-joomla.tw1.ru"
CACHE_DIR = os.path.join(os.path.dirname(__file__), "cache")
os.makedirs(CACHE_DIR, exist_ok=True)

# Заголовок настоящего браузера (чтобы сервер колледжа не тормозил запрос)
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
}


def get_schedule_cache_ttl() -> int:
    """
    Умный срок жизни кэша расписания:
    - В воскресенье (когда колледж выкладывает новую неделю) и в понедельник до 11:00
      проверяем сайт каждые 3 минуты (180 сек), чтобы новая неделя появилась почти мгновенно!
    - В остальные дни — раз в 15 минут (900 сек).
    """
    now = datetime.now()
    if now.weekday() == 6 or (now.weekday() == 0 and now.hour < 11):
        return 180
    return 900


def is_schedule_week_outdated(data: Any) -> bool:
    """
    Проверяет, не устарела ли неделя в кэше.
    Если сегодняшняя дата больше последней даты в расписании — неделя уже прошла,
    кэш считается устаревшим и мы сразу идём на сайт колледжа за новой неделей.
    """
    if not isinstance(data, dict):
        return True
    days = data.get("days")
    if not days:
        return True

    last_date = None
    for d in days:
        day_info = d.get("day_info", "")
        match = re.search(r"(\d{2})\.(\d{2})\.(\d{4})", day_info)
        if match:
            try:
                parsed = date(int(match.group(3)), int(match.group(2)), int(match.group(1)))
                if last_date is None or parsed > last_date:
                    last_date = parsed
            except ValueError:
                pass

    if last_date is None:
        return False
    return date.today() > last_date


def _read_disk_cache(filename: str, max_age_seconds: int = 1800) -> Any:
    """Читает данные из файла кэша, если он свежее max_age_seconds (30 минут)."""
    filepath = os.path.join(CACHE_DIR, filename)
    if os.path.exists(filepath):
        try:
            mtime = os.path.getmtime(filepath)
            # Если файл не старый
            if time.time() - mtime < max_age_seconds:
                with open(filepath, "r", encoding="utf-8") as f:
                    return json.load(f)
        except Exception:
            pass
    return None


def _write_disk_cache(filename: str, data: Any):
    """Сохраняет данные на диск."""
    filepath = os.path.join(CACHE_DIR, filename)
    try:
        with open(filepath, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as e:
        print(f"Ошибка записи кэша: {e}")


def get_groups(force: bool = False) -> List[Dict[str, str]]:
    """
    Получить список всех групп колледжа.
    Кэш на 6 часов (21600 сек).
    """
    if not force:
        cached = _read_disk_cache("groups.json", max_age_seconds=21600)
        if cached:
            return cached

    url = f"{BASE_URL}/cg.htm"
    try:
        # Ставим таймаут 60 сек, так как сервер колледжа медленный
        with httpx.Client(timeout=60.0, headers=HEADERS) as client:
            response = client.get(url)
            response.encoding = "utf-8"
            soup = BeautifulSoup(response.text, "html.parser")

            groups = []
            links = soup.find_all("a", class_="z0")
            for link in links:
                group_name = link.text.strip()
                group_file = link.get("href", "").strip()
                if group_name and group_file:
                    groups.append({
                        "id": group_file,
                        "name": group_name
                    })

            if groups:
                _write_disk_cache("groups.json", groups)
                return groups
    except Exception as e:
        print(f"⚠️ Ошибка при загрузке групп с сайта: {e}")

    # Если загрузка не удалась, но есть старый кэш — отдаем его!
    old_cache = _read_disk_cache("groups.json", max_age_seconds=99999999)
    if old_cache:
        return old_cache

    return []


def get_schedule(group_file: str, force: bool = False) -> Dict[str, Any]:
    """
    Получить расписание для конкретной группы (например, "cg8.htm").
    Умный кэш: 3 мин в Вс/Пн утром, 15 мин в будни; авто-сброс при смене недели.
    """
    cache_name = f"schedule_{group_file}.json"
    if not force:
        cached = _read_disk_cache(cache_name, max_age_seconds=get_schedule_cache_ttl())
        if cached and not is_schedule_week_outdated(cached):
            return cached

    url = f"{BASE_URL}/{group_file}"
    try:
        with httpx.Client(timeout=60.0, headers=HEADERS) as client:
            response = client.get(url)
            response.encoding = "utf-8"
            soup = BeautifulSoup(response.text, "html.parser")

            h1 = soup.find("h1")
            group_name = h1.text.replace("Группа:", "").strip() if h1 else group_file

            ref = soup.find("div", class_="ref")
            updated_at = ref.text.strip() if ref else ""

            table = soup.find("table", class_="inf")
            if not table:
                return {"group": group_name, "updated_at": updated_at, "days": []}

            days_data = []
            current_day = None

            for row in table.find_all("tr"):
                if row.find("td", class_="hd0"):
                    continue

                cells = row.find_all("td")
                if not cells:
                    continue

                first_cell = cells[0]
                if first_cell.get("rowspan"):
                    day_text = first_cell.get_text(separator=" ").strip()
                    current_day = {
                        "day_info": day_text,
                        "lessons": []
                    }
                    days_data.append(current_day)
                    lesson_num_cell = cells[1]
                    lesson_cells = cells[2:]
                else:
                    lesson_num_cell = cells[0]
                    lesson_cells = cells[1:]

                lesson_num = lesson_num_cell.text.strip()
                if not lesson_num.isdigit():
                    continue

                subgroup_index = 1
                for cell in lesson_cells:
                    if "nul" in cell.get("class", []):
                        subgroup_index += 1
                        continue

                    subject_tag = cell.find("a", class_="z1")
                    room_tag = cell.find("a", class_="z2")
                    teacher_tag = cell.find("a", class_="z3")
                    colspan = int(cell.get("colspan", 1))

                    if subject_tag:
                        subject_name = subject_tag.text.strip()
                        room_name = room_tag.text.strip() if room_tag else ""
                        teacher_name = teacher_tag.text.strip() if teacher_tag else ""

                        subgroup = 0 if colspan >= 2 else subgroup_index

                        if current_day:
                            current_day["lessons"].append({
                                "number": int(lesson_num),
                                "subject": subject_name,
                                "room": room_name,
                                "teacher": teacher_name,
                                "subgroup": subgroup
                            })

                    subgroup_index += 1

            result = {
                "group": group_name,
                "updated_at": updated_at,
                "days": days_data
            }

            if days_data:
                _write_disk_cache(cache_name, result)

            return result
    except Exception as e:
        print(f"⚠️ Ошибка при парсинге расписания {group_file}: {e}")
        old_cache = _read_disk_cache(cache_name, max_age_seconds=99999999)
        if old_cache:
            return old_cache

    return {"group": group_file, "updated_at": "", "days": []}


def get_teachers(force: bool = False) -> List[Dict[str, str]]:
    """
    Получить список всех преподавателей колледжа.
    Кэш на 6 часов (21600 сек).
    """
    if not force:
        cached = _read_disk_cache("teachers.json", max_age_seconds=21600)
        if cached:
            return cached

    url = f"{BASE_URL}/cp.htm"
    try:
        with httpx.Client(timeout=60.0, headers=HEADERS) as client:
            response = client.get(url)
            response.encoding = "utf-8"
            soup = BeautifulSoup(response.text, "html.parser")

            teachers = []
            links = soup.find_all("a", class_="z0")
            for link in links:
                teacher_name = link.text.strip()
                teacher_file = link.get("href", "").strip()
                if teacher_name and teacher_file:
                    teachers.append({
                        "id": teacher_file,
                        "name": teacher_name
                    })

            if teachers:
                _write_disk_cache("teachers.json", teachers)
                return teachers
    except Exception as e:
        print(f"⚠️ Ошибка при загрузке преподавателей: {e}")

    old_cache = _read_disk_cache("teachers.json", max_age_seconds=99999999)
    if old_cache:
        return old_cache

    return []


def get_teacher_schedule(teacher_file: str, force: bool = False) -> Dict[str, Any]:
    """
    Получить расписание преподавателя (например, 'cp23.htm').
    Умный кэш: 3 мин в Вс/Пн утром, 15 мин в будни; авто-сброс при смене недели.
    """
    cache_name = f"schedule_teacher_{teacher_file}.json"
    if not force:
        cached = _read_disk_cache(cache_name, max_age_seconds=get_schedule_cache_ttl())
        if cached and not is_schedule_week_outdated(cached):
            return cached

    url = f"{BASE_URL}/{teacher_file}"
    try:
        with httpx.Client(timeout=60.0, headers=HEADERS) as client:
            response = client.get(url)
            response.encoding = "utf-8"
            soup = BeautifulSoup(response.text, "html.parser")

            h1 = soup.find("h1")
            teacher_name = h1.text.replace("Преподаватель:", "").strip() if h1 else teacher_file

            ref = soup.find("div", class_="ref")
            updated_at = ref.text.strip() if ref else ""

            table = soup.find("table", class_="inf")
            if not table:
                return {"teacher": teacher_name, "updated_at": updated_at, "days": []}

            days_data = []
            current_day = None

            for row in table.find_all("tr"):
                if row.find("td", class_="hd0"):
                    continue
                cells = row.find_all("td")
                if not cells:
                    continue

                first_cell = cells[0]
                if first_cell.get("rowspan"):
                    day_text = first_cell.get_text(separator=" ").strip()
                    current_day = {
                        "day_info": day_text,
                        "lessons": []
                    }
                    days_data.append(current_day)
                    lesson_num_cell = cells[1]
                    lesson_cells = cells[2:]
                else:
                    lesson_num_cell = cells[0]
                    lesson_cells = cells[1:]

                lesson_num = lesson_num_cell.text.strip()
                if not lesson_num.isdigit():
                    continue

                for cell in lesson_cells:
                    if "nul" in cell.get("class", []):
                        continue
                    group_tag = cell.find("a", class_="z1")
                    room_tag = cell.find("a", class_="z2")
                    subject_tag = cell.find("a", class_="z3")

                    if subject_tag or group_tag:
                        group_name = group_tag.text.strip() if group_tag else ""
                        room_name = room_tag.text.strip() if room_tag else ""
                        subject_name = subject_tag.text.strip() if subject_tag else ""

                        if current_day:
                            current_day["lessons"].append({
                                "number": int(lesson_num),
                                "subject": subject_name,
                                "group": group_name,
                                "room": room_name,
                            })

            result = {
                "teacher": teacher_name,
                "updated_at": updated_at,
                "days": days_data
            }

            if days_data:
                _write_disk_cache(cache_name, result)

            return result
    except Exception as e:
        print(f"⚠️ Ошибка при парсинге расписания преподавателя {teacher_file}: {e}")
        old_cache = _read_disk_cache(cache_name, max_age_seconds=99999999)
        if old_cache:
            return old_cache

    return {"teacher": teacher_file, "updated_at": "", "days": []}


if __name__ == "__main__":
    print("🚀 Тестируем парсер...")
    groups = get_groups()
    print(f"✅ Найдено групп: {len(groups)}")
    teachers = get_teachers()
    print(f"✅ Найдено преподавателей: {len(teachers)}")
