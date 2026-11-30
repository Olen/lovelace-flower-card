# 🌸 Flower Card for Home Assistant

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg?style=for-the-badge)](https://github.com/hacs/integration)
[![GitHub Release](https://img.shields.io/github/v/release/Olen/lovelace-flower-card?style=for-the-badge)](https://github.com/Olen/lovelace-flower-card/releases)

A Lovelace card for displaying plant data from the [Plant Monitor](https://github.com/Olen/homeassistant-plant) integration. Shows sensor readings, thresholds, and health status in a compact visual layout.

> [!IMPORTANT]
> This card requires the [Plant Monitor](https://github.com/Olen/homeassistant-plant) custom integration. It is **not** compatible with the built-in plant integration.

> [!CAUTION]
> **From version 2026.12, the card requires Home Assistant 2026.8 or newer**, in step with Plant Monitor 2026.12. Version 2026.11.4 is the last release for older Home Assistant versions.

---

## 📑 Table of Contents

- [🌸 Flower Card for Home Assistant](#-flower-card-for-home-assistant)
  - [📦 Installation](#-installation)
  - [⚙️ Configuration](#️-configuration)
  - [🖼️ Display Types](#️-display-types)
  - [📊 Show Bars](#-show-bars)
  - [📏 Extra Bars](#-extra-bars)
  - [🌿 Care Info](#-care-info)
  - [🪴 Flower Care Card](#-flower-care-card)
  - [🗓️ Flower Care Agenda](#️-flower-care-agenda)
  - [🔋 Battery Sensor](#-battery-sensor)
  - [🏷️ Extra Badges](#️-extra-badges)
  - [🔍 Image Lightbox](#-image-lightbox)
  - [🎨 Other Options](#-other-options)
  - [☕ Support](#-support)

---

## 📦 Installation

From version 2026.11.0, the card comes with the [Plant Monitor](https://github.com/Olen/homeassistant-plant) integration. Install Plant Monitor and the card is ready to use on your dashboards. There is nothing else to install.

### Moving from the HACS copy

When you update to a Plant Monitor version that includes the card, and you installed the card from HACS or added `flower-card.js` under **Settings** → **Dashboards** → **Resources** yourself, Home Assistant shows a repair asking you to remove that copy:

1. Uninstall **Flower Card** in HACS, or delete its resource under **Resources** if you added it by hand
2. Refresh the browser

Your dashboards keep working the whole time, and they need no changes.

### Older Plant Monitor versions

Plant Monitor before 2026.11.0 does not include the card. Install it yourself:

- **Via the Marketplace** (HACS before Home Assistant 2026.11): select the button below, or add [this repo](https://github.com/Olen/lovelace-flower-card) as a custom repository with type **Dashboard**. Click **Install** in the "Flower Card" repository and refresh the browser.

  [![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=Olen&repository=lovelace-flower-card&category=plugin)

- **Manually:** download `flower-card.js` into your `<config>/www/` folder, add `/local/<path to>/flower-card.js` as a **JavaScript Module** under **Settings** → **Dashboards** → **Resources**, and refresh the browser.

---

## ⚙️ Configuration

The card can be set up from the GUI:

![GUI editor](https://github.com/user-attachments/assets/a2b1aea4-c2ed-4305-9b14-10ae2d17a34a)

Or via YAML:

```yaml
type: custom:flower-card
entity: plant.my_plant
```

### All Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `entity` | string | **Required** | The plant entity ID |
| `name` | string or name parts | Home Assistant's name for the plant | Text, or the parts to build the name from (see [Custom Name](#custom-name)) |
| `display_type` | string | `full` | Display mode: `full` or `compact` |
| `hide_units` | boolean | Based on display_type | Hide value/unit next to bars |
| `bars_per_row` | number | Based on display_type | Number of bars per row (1 or 2) |
| `show_limits` | boolean | `false` | Show the min and max thresholds under each bar |
| `battery_sensor` | string | — | Entity ID of a battery sensor |
| `show_bars` | list | All | Measurement bars to show |
| `show_care` | list | — | Care guidance text boxes to show ([details](#-care-info)) |
| `show_next_care` | boolean | `false` | One line under the bars with the two most urgent care tasks and their **Done** buttons, as on the [Flower Care Card](#-flower-care-card). Needs Plant Monitor 2026.12 or newer |
| `hide_species` | boolean | `false` | Hide the species name |
| `hide_image` | boolean | `false` | Hide the plant image |
| `extra_badges` | list | — | Additional icons ([details](EXTRA_BADGES.md)) |
| `extra_bars` | list | — | Bars for other sensors, such as a reservoir level ([details](#-extra-bars)) |

### Full Example

```yaml
type: custom:flower-card
entity: plant.my_plant
name: "My Monstera"
display_type: full
battery_sensor: sensor.plant_sensor_battery
hide_species: false
hide_image: false
show_bars:
  - illuminance
  - humidity
  - moisture
  - conductivity
  - temperature
  - dli
show_care:
  - care_watering
  - care_sunlight
extra_badges:
  - entity: sensor.room_humidity
    icon: mdi:water-percent
  - entity: binary_sensor.window_open
    color_on: orange
    color_off: grey
```

<img width="484" height="256" alt="Full card example" src="https://github.com/user-attachments/assets/faeaeb66-7990-4bbe-9af4-3a4d8648c1c8" />

---

## 🖼️ Display Types

### Full *(default)*

```yaml
type: custom:flower-card
entity: plant.my_plant
display_type: full
```

### Compact

A smaller card layout with hidden units and single-column bars:

```yaml
type: custom:flower-card
entity: plant.my_plant
display_type: compact
```

<img width="483" height="291" alt="Compact card" src="https://github.com/user-attachments/assets/4951c49f-a112-43af-9684-c399bd30dd94" />

### Fine-Grained Overrides

The display type sets defaults you can override individually:

| Setting | Full | Compact |
|---------|------|---------|
| `hide_units` | `false` | `true` |
| `bars_per_row` | `2` | `1` |

```yaml
# Compact header but 2 bars per row with units
type: custom:flower-card
entity: plant.my_plant
display_type: compact
bars_per_row: 2
hide_units: false
```

---

## 📊 Show Bars

Select which measurement bars to display:

```yaml
show_bars:
  - moisture
  - temperature
  - illuminance
```

Available bars: `moisture`, `temperature`, `conductivity`, `illuminance`, `humidity`, `dli`, `co2`, `soil_temperature`

---

## 📏 Extra Bars

Add bars for sensors that are not part of the plant, such as the water reservoir of a self-watering pot or the weight of the pot. They look like the plant's own bars and come after them.

```yaml
extra_bars:
  - entity: sensor.ivy_reservoir_level
    name: Reservoir
    icon: mdi:cup-water
    min: 20
  - entity: sensor.pot_weight
    min: 900
    max: 2500
```

| Option | Default | Description |
|--------|---------|-------------|
| `entity` | *(required)* | Any entity with a numeric state |
| `name` | The entity's name | Shown in the tooltip |
| `icon` | The entity's icon, else `mdi:gauge` | |
| `min` | `0` | Where the bar starts. Below it, the bar turns red |
| `max` | `100` | Where the bar ends. Above it, the bar turns red |

Click a bar to open the entity. An entity that is missing or has no numeric value shows as an unavailable bar.

---

## 🌿 Care Info

Show OpenPlantbook care guidance as text boxes on the card. Select which fields to display:

```yaml
show_care:
  - care_watering
  - care_sunlight
  - care_soil
  - care_pruning
  - care_fertilization
```

Available fields: `care_watering`, `care_sunlight`, `care_soil`, `care_pruning`, `care_fertilization`

Each selected field renders as a labeled text box — and only when the plant actually has that care attribute, so missing or empty fields are skipped automatically.

> **Note:** Care text comes from [OpenPlantbook](https://open.plantbook.io/) via the [plant integration](https://github.com/Olen/homeassistant-plant). Existing plants need a **species refresh** before the `care_*` attributes appear (newly added plants get them automatically). You can confirm the data on your `plant.…` entity under **Developer Tools → States**.

---

## 🪴 Flower Care Card

The flower card shows how your plant is doing right now. The **flower care card** shows what it needs from you: what to do, when, and how. Use them side by side.

It comes with the flower card. If the flower card works, the flower care card is already installed.

```yaml
type: custom:flower-care-card
entity: plant.monstera
display_type: full   # or compact
```

| Option | Default | Description |
|--------|---------|-------------|
| `entity` | *(required)* | A `plant.…` entity |
| `display_type` | `full` | `full` shows every row unfolded; `folded` keeps the normal header but folds the rows, so the card fits next to a flower card; `compact` uses the small header and folds the rows (tap a row to unfold it) |
| `name` | Entity name | As on the flower card, see [Custom Name](#custom-name) |
| `battery_sensor` | — | As on the flower card, see [Battery Sensor](#-battery-sensor) |
| `extra_badges` | — | As on the flower card, see [Extra Badges](#️-extra-badges) |
| `show_care` | *(all)* | Which care areas to show: `care_watering`, `care_fertilization`, `care_repotting`, `care_pruning`, `care_sunlight`, `care_soil`. Omitted = all. The rows keep their order whatever order you list them in |
| `hide_species` | `false` | As on the flower card, see [Hide Species / Image](#hide-species--image) |
| `hide_image` | `false` | As on the flower card, see [Hide Species / Image](#hide-species--image) |
| `show_tasks` | `true` | Show [extra tasks](#extra-tasks) from the to-do list |

> **Note:** The card needs [Plant Monitor](https://github.com/Olen/homeassistant-plant) **2026.12 or newer**. With an older version it only shows the care advice. Task-related parts (due dates, the **Done** button, red rows for due tasks) appear only when the plant has a to-do list. Choose one under **Settings → Devices & Services → Plant Monitor → *your plant* → Configure → Care tasks**.

### What the card shows

The header is the same as on the flower card. Below it is one row per care area:

| Row | Shows |
|-----|-------|
| 💧 **Water** | When the soil is expected to be dry at the current rate (if the plant has a moisture sensor), the moisture reading, when it was last watered, and the watering advice |
| 🧪 **Fertilize** | The conductivity reading, when it was last fertilized, and the fertilizing advice |
| 🪴 **Repot** | When it was last repotted, and when it is next due on a schedule |
| ✂️ **Prune** | The pruning advice, and when it is next due on a schedule |
| ☀️ **Light** | The light advice. Red when the plant has a light problem (illuminance or DLI) |
| 🪨 **Soil** | The soil advice |

The advice comes from [OpenPlantbook](https://open.plantbook.io/) and is shown as written; OpenPlantbook only provides it in English. A row with nothing to say is left out.

### Sensor or schedule

How a task row behaves depends on how the plant is set up. You choose with the plant's **"Use … as problem trigger"** checkboxes and the intervals under **Care tasks**. The [Plant Monitor documentation](https://github.com/Olen/homeassistant-plant#-care-tasks-preview) explains the details.

- **The sensor decides** (checkbox checked): when the soil is too dry or the conductivity too low, the row turns red and says *due today*. The task closes by itself when the sensor sees that you watered or fertilized. The **Done** button is always outlined here and asks first ("The sensor has not seen a watering. Mark as done anyway?"), for the times the sensor missed it.
- **On a schedule** (checkbox unchecked, interval set): the row shows when the next task is due, with a bar running from the last time it was done to the due date, and a **Done** button.
  - A **solid** button means the task is due or overdue. Press it when you have done the job.
  - An **outlined** button means it is not due yet. Pressing it asks first, so a stray tap doesn't log a job you haven't done.
- **Nothing** (checkbox unchecked, interval 0): the row only shows the advice.

When Done asks first, the question also has a **Done on** date, set to today. Forgot to press Done yesterday? Pick yesterday: the plant records the care on that day and plans the next task from it. A solid Done always means today.

A watering or fertilizing the plant notices by itself ticks the task off too, whichever way you set it up.

A task without a due date counts as due now: the plant always dates its own tasks, so an undated one was added by hand, and the card takes it as something to do today. The same goes for [extra tasks](#extra-tasks).

### Snooze

A row with an open task has a ⏰ button. The button appears when the task is due within two days or overdue. It moves the task's due date by 1 day, 3 days or 1 week, counted from today if the task is overdue, or to a date you pick (handy for a plant resting over winter). Nothing else changes: the task stays in your to-do list with the new date.

On a schedule, the menu also has **Skip**: it moves the task one interval on from its old due date, so skipping a fertilizing keeps the rhythm instead of shortening the next cycle.

### Extra tasks

Water, Fertilize, Repot and Prune are built in: the plant handles them. You can add your own tasks to the plant's to-do list too, such as "Fill reservoir" or "Wipe the leaves", by hand or from an automation. The card shows each open one as a row under the care rows, titled with the item's own name, with **Done**, snooze and red rows working as for the built-in tasks.

A task belongs to a plant through a line in the item's description:

```
plant.monstera · task:fill_reservoir
```

The part after `task:` names the task (its name in lowercase, with `_` for spaces) and lets an automation find it again; the item's summary is what the card shows. An item can belong to several plants, with one such line per plant: one cistern task for all the pots it waters. A task can share a name with a built-in type, so `water` (from the sensor) and `task:water` (a timed one) can both exist.

### Red rows

A row turns red when its task is due today or overdue, or when the plant has an active problem for that row (moisture for Water, conductivity for Fertilize, illuminance or DLI for Light). A task with a due date in the future is not red until that date. If the plant still reports a problem for the row, the row turns yellow and says *snoozed until* the date: you have seen the problem and put it off. A problem with no open task is yellow too, with *done* and the date, while the sensor has not had time to show the care: a day after watering, and for fertilizing until a day after the next watering (fertilizer shows in the conductivity only once water reaches it). After that it is red again. Rows stay red when they are folded. When no row is red or yellow, a small *All good* line at the top says so.

### Wide cards

The card arranges itself by its own width. When there is room, the rows are shown in two columns, in pairs: Water next to Fertilize, Repot next to Prune, and Light next to Soil. This works the same in Sections, Masonry and Panel views. In a Sections view the card takes the full section width (12 columns) by default, which is where the rows become readable; whether that gives two columns depends on the section's width.

### Without a to-do list

The card still shows the predicted watering, the readings, when things were last done (as far as the plant has noticed), and the advice. There are no due dates, no **Done** buttons and no red rows for tasks, and a short note at the bottom tells you where to add a list.

---

## 🗓️ Flower Care Agenda

The **flower care agenda** lists the care tasks of all your plants in one card, soonest first: what needs doing today, this week, and in which room. Like the flower care card, it comes with the flower card.

```yaml
type: custom:flower-care-agenda
area: stue        # leave out for the whole home
```

| Option | Default | Description |
|--------|---------|-------------|
| `title` | The area or floor name, or "Plants" | Card title |
| `area` | — | Only plants in this area. A plant's area is its own, or else its device's |
| `floor` | — | Only plants on this floor |
| `label` | — | Only plants with this label |
| `exclude_label` | — | Leave out plants with this label |
| `group_by` | `due` | `due`: Today (overdue first), Tomorrow, This week. `area`: one block per room |
| `days` | `7` | How far ahead to list tasks. Later tasks fold into "N more later" |
| `show_care` | *(all)* | Which tasks to list: `care_watering`, `care_fertilization`, `care_repotting`, `care_pruning` |
| `show_predictions` | `true` | List the predicted watering of plants with a moisture sensor |
| `show_tasks` | `true` | List [extra tasks](#extra-tasks) from the plants' to-do lists |
| `show_filters` | `false` | Chips under the title to filter by room and by type of task |

> **Note:** Like the flower care card, the agenda needs [Plant Monitor](https://github.com/Olen/homeassistant-plant) **2026.12 or newer**.

Each row shows the plant, the task and when it is due. Tap the plant to open it. The rows behave as on the [flower care card](#-flower-care-card): a **Done** button for tasks on a schedule (outlined and asking first when not due yet), an outlined one that always asks for tasks the sensor closes by itself, the ⏰ snooze button when the task is due within two days, and a red background when a task is due, overdue, or the plant has a problem. A predicted watering is shown in italics and has no button: it is not a task, but it puts the week's watering in one list.

An [extra task](#extra-tasks) that belongs to several plants is listed once, with all their names, under the first plant's room.

Tasks ticked off today fold into a **Completed today (N)** line at the bottom, so a tick does not just vanish. Lists that keep no completion time (only Local To-do, CalDAV, Google Tasks and iCloud keep one) do not show it.

When two or more plants on a watering schedule are due, a **Water all** button completes them in one go. With `group_by: area` the button is in each room's heading, for that room's plants.

In a Sections view the card is 12 columns wide by default; from about 620 px it shows the tasks in two columns.

---

## 🔋 Battery Sensor

Add a battery indicator to the card header. The icon changes color based on level:

| Level | Color |
|-------|-------|
| >= 40% | 🟢 Green |
| 20–39% | 🟠 Orange |
| < 20% | 🔴 Red |

```yaml
battery_sensor: sensor.plant_sensor_battery
```

![Battery sensor](https://user-images.githubusercontent.com/203184/190199923-6060efbf-7306-49e5-bbc4-26dc922d3180.png)

---

## 🏷️ Extra Badges

Add additional icons next to the battery icon — sensor values, binary states, action buttons, or static labels.

```yaml
extra_badges:
  - entity: sensor.room_humidity
    icon: mdi:water-percent
  - entity: binary_sensor.grow_light_on
    icon: mdi:lightbulb
    color_on: yellow
    color_off: grey
  - entity: input_button.water_plant
```

For the full reference with all badge types and options, see **[EXTRA_BADGES.md](EXTRA_BADGES.md)**.

### Example card with all bars, various badges and care info

<img width="531" height="574" alt="image" src="https://github.com/user-attachments/assets/8452d48d-baf3-40f4-9979-fbb48860260d" />



---

## 🔍 Image Lightbox

Tap the plant's thumbnail to open the full-size image in a popup, with the plant's name shown below it — handy for telling apart multiple plants of the same species that have different photos. Tap the plant **name** (or anywhere else in the header) to open the standard more-info dialog.

> **Note:** This changed the previous behavior, where tapping the image opened more-info. Cards with no image or with `hide_image: true` are unaffected — tapping still opens more-info.

No configuration is needed; the lightbox is enabled automatically whenever the card shows a real plant image (not the placeholder).

---

## 🎨 Other Options

### Custom Name

Type your own name:

```yaml
name: "Living Room Monstera"
```

Or, on Home Assistant 2025.11 and later, pick the parts Home Assistant builds the name from, the same way as on its own cards. The same `name` works on every flower card, and each card fills in its own plant's area, device and name:

```yaml
name:
  - type: area
  - type: text
    text: " · "
  - type: entity
```

The parts are `entity`, `device`, `area`, `floor` and `text`. The card editor offers the same name picker as Home Assistant's own cards. On older versions the card shows Home Assistant's default name instead.

### Hide Species / Image

```yaml
hide_species: true
hide_image: true
```

---

## ☕ Support

<a href="https://www.buymeacoffee.com/olatho" target="_blank">
<img src="https://user-images.githubusercontent.com/203184/184674974-db7b9e53-8c5a-40a0-bf71-c01311b36b0a.png" style="height: 50px !important;">
</a>

---

*This card is a fork of [thomasloven/lovelace-flower-card](https://github.com/thomasloven/lovelace-flower-card). After version 3.0.0 the card was largely rewritten; only the original design and layout have been kept.*
