/**
 * @fileoverview Renders the focused-car HUD, merging live telemetry and vehicle damage
 * into a single racing-game style cluster.
 */

/** @brief Fill styles for SVG damage regions, keyed by severity tier. Tier 0 is the template's original fill. */
const DAMAGE_REGION_FILLS =
{
    0: { color: '#ebebeb', opacity: 1.00 },
    1: { color: '#facc15', opacity: 0.78 },
    2: { color: '#f97316', opacity: 0.85 },
    3: { color: '#ef4444', opacity: 0.90 }
};

const TIRE_ICON_STATES = ['wet', 'soft', 'medium', 'hard'];
const SECTOR_STATES = ['inactive', 'green', 'yellow', 'purple'];
const LAP_STATES = ['lap-green', 'lap-yellow', 'lap-purple'];
const DELTA_STATES = ['gaining', 'losing'];
const ENERGY_STATES = ['low', 'critical'];

/** @brief RPM shift-light strip layout, shared with the segment strip in index.html. */
const RPM_STRIP_SEGMENTS = 15;
const RPM_STRIP_RED = 3;
const RPM_STRIP_YELLOW = 3;

class HudPanel
{
    /**
     * Creates the HUD panel and subscribes to shared overlay state.
     * @param {string} selector CSS selector for the panel root element.
     * @param {StateManager} stateManager Shared state store.
     */
    constructor(selector, stateManager)
    {
        this.element = document.querySelector(selector);
        this.stateManager = stateManager;

        if (!this.element)
        {
            console.error(`HudPanel: Element ${selector} not found`);
            return;
        }

        this.maxSpeed = 350;
        this.maxRpm = 13000;

        this.standings = null;
        this.vehicle = null;
        this.classBestMiniSectors = [];
        this.tireIconKey = null;

        this.classBadge = this.element.querySelector('.hud-class-badge');
        this.driverName = this.element.querySelector('.hud-driver-name');
        this.carNumber = this.element.querySelector('.hud-car-number');
        this.tyreIcon = this.element.querySelector('.tyre-icon');
        this.tyreAge = this.element.querySelector('.tyre-age');

        this.rpmSegments = Array.from(this.element.querySelectorAll('.hud-rpm-seg'));
        this.speedValue = this.element.querySelector('.hud-speed-value');
        this.gearLabel = this.element.querySelector('.hud-gear-label');
        this.rpmNumber = this.element.querySelector('.hud-rpm-number');
        this.throttleFill = this.element.querySelector('.hud-pedal-fill.throttle');
        this.brakeFill = this.element.querySelector('.hud-pedal-fill.brake');
        this.throttleValue = this.element.querySelector('.throttle-value');
        this.brakeValue = this.element.querySelector('.brake-value');

        this.lastLapTime = this.element.querySelector('.last-lap-time');
        this.gapToNext = this.element.querySelector('.gap-to-next');
        this.bestLapTime = this.element.querySelector('.best-lap-time');
        this.gapToLeader = this.element.querySelector('.gap-to-ldr');
        this.deltaValue = this.element.querySelector('.hud-delta');
        this.energyLabel = this.element.querySelector('.energy-label');
        this.energyValue = this.element.querySelector('.hud-energy-value');
        this.energyWrap = this.element.querySelector('.hud-energy-wrap');
        this.energyFill = this.element.querySelector('.hud-energy-fill');

        this.currentSectors = [];
        this.bestSectors = [];
        this.miniBlocks = [];

        for (let i = 1; i <= 3; i++)
        {
            this.currentSectors.push(this.element.querySelector(`.current-sector-${i}-time`));
            this.bestSectors.push(this.element.querySelector(`.best-sector-${i}-time`));
        }

        for (const container of this.element.querySelectorAll('.mini-sectors'))
        {
            this.miniBlocks.push(Array.from(container.querySelectorAll('.mini-block')));
        }

        this.svgNodes = null;
        this._initRpmStrip();
        this._loadTemplate();
        this.stateManager.subscribe(this.handleStateChange.bind(this));
    }

    /**
     * Assigns the fixed green/yellow/red zones to the RPM strip segments.
     */
    _initRpmStrip()
    {
        this.rpmSegments.forEach((segment, i) =>
        {
            const fromEnd = this.rpmSegments.length - i;
            const zone = fromEnd <= RPM_STRIP_RED ? 'red'
                : fromEnd <= RPM_STRIP_RED + RPM_STRIP_YELLOW ? 'yellow'
                : 'green';

            segment.classList.add(zone);
        });
    }

    /**
     * Stores standings updates and resolves the focused vehicle.
     * @param {string} key Updated state key.
     * @param {*} value Updated value.
     */
    handleStateChange(key, value)
    {
        if (key === 'standings')
        {
            this.standings = value;
            this.vehicle = value ? StandingsGetFocus(value) : null;
            this.classBestMiniSectors = this._getClassBestMiniSectors();
        }
    }

    /**
     * Loads the base and damage SVG templates and layers the damage template on top.
     */
    _loadTemplate()
    {
        const container = this.element.querySelector('.hud-damage-vehicle');
        if (!container) return;

        const loadSvg = url => fetch(url)
            .then(response =>
            {
                if (!response.ok)
                {
                    throw new Error(`HTTP ${response.status}`);
                }

                return response.text();
            })
            .then(markup =>
            {
                const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
                const root = parsed.documentElement;

                if (!root || root.nodeName.toLowerCase() !== 'svg')
                {
                    throw new Error('Invalid SVG markup');
                }

                const svg = document.importNode(root, true);
                svg.removeAttribute('width');
                svg.removeAttribute('height');
                return svg;
            });

        Promise.all([
              loadSvg('../shared/img/misc/gt3-base.svg'),
              loadSvg('../shared/img/misc/gt3-dmg.svg')
            ])
            .then(([baseSvg, dmgSvg]) =>
            {
                container.replaceChildren(baseSvg, dmgSvg);

                const corners =
                [
                    'fl', 'fr',
                    'rl', 'rr'
                ];

                this.svgNodes =
                {
                    body:
                    {
                        dmg_f: dmgSvg.querySelector('#dmg_f'),
                        dmg_l: dmgSvg.querySelector('#dmg_l'),
                        dmg_r: dmgSvg.querySelector('#dmg_r'),
                        dmg_b: dmgSvg.querySelector('#dmg_b'),
                        dmg_wing: dmgSvg.querySelector('#dmg_wing')
                    },
                    wheels: corners.map(corner => dmgSvg.querySelector(`#wheel_${corner}`))
                };

                this.update();
            })
            .catch(error => console.error('HudPanel: Failed to load vehicle template', error));
    }

    /**
     * Toggles a single active state class on an element.
     * @param {Element|null} el Target element.
     * @param {Array<string>} states All mutually exclusive state classes.
     * @param {string} active Active class name.
     */
    _setStateClass(el, states, active)
    {
        if (!el)
        {
            return;
        }

        for (const cls of states)
        {
            el.classList.toggle(cls, cls === active);
        }
    }

    /**
     * Updates the RPM shift-light strip from the current engine speed.
     * @param {number} rpm Current RPM.
     * @param {number} maxRpm Rev limit.
     */
    _updateRpmStrip(rpm, maxRpm)
    {
        const ratio = maxRpm > 0 ? rpm / maxRpm : 0;
        const active = Math.max(0, Math.min(this.rpmSegments.length, Math.ceil(ratio * this.rpmSegments.length)));

        this.rpmSegments.forEach((segment, i) => segment.classList.toggle('active', i < active));
    }

    /**
     * Updates speed, gear, RPM strip, throttle, and brake widgets.
     */
    _updateGauges()
    {
        const telemetry = this.vehicle.telemetry;
        if (!telemetry) { return; }

        const maxRpm = telemetry.max_rpm > 0 ? telemetry.max_rpm : this.maxRpm;
        const speed = Math.min(telemetry.speed, this.maxSpeed);
        const gear = telemetry.gear;
        const rpm = Math.max(0, telemetry.rpm);

        this.speedValue.textContent = Math.round(speed);
        this.gearLabel.textContent = gear < 0 ? 'R' : gear === 0 ? 'N' : gear;
        this.gearLabel.classList.toggle('redline', gear > 0 && rpm > maxRpm * 0.9);
        this.rpmNumber.textContent = Math.round(rpm);
        this._updateRpmStrip(rpm, maxRpm);

        const throttle = Math.max(0, Math.min(1, telemetry.throttle));
        const brake = Math.max(0, Math.min(1, telemetry.brake));

        this.throttleFill.style.height = (throttle * 100) + '%';
        this.brakeFill.style.height = (brake * 100) + '%';
        this.throttleValue.textContent = Math.round(throttle * 100);
        this.brakeValue.textContent = Math.round(brake * 100);
    }

    /**
     * Applies the current-sector state color.
     * @param {Element} el Sector element.
     * @param {number} current Current sector time.
     * @param {number} best Personal best sector time.
     */
    _updateCurrentSector(el, current, best)
    {
        let state = 'inactive';
        if (IsValidTime(current))
        {
            state = IsValidTime(best) && current <= best ? 'green' : 'yellow';
        }
        this._setStateClass(el, SECTOR_STATES, state);
    }

    /**
     * Applies the best-sector state color.
     * @param {Element} el Sector element.
     * @param {number} sector Vehicle best sector time.
     * @param {number} best Class-best sector time.
     */
    _updateBestSector(el, sector, best)
    {
        let state = 'inactive';
        if (IsValidTime(sector))
        {
            state = best > 0 && Math.abs(best - sector) <= 0.001 ? 'purple' : 'green';
        }
        this._setStateClass(el, SECTOR_STATES, state);
    }

    /**
     * Normalizes mini-sector payloads that may be arrays or wrapped objects.
     * @param {Array<number>|{time: Array<number>}|null} group Mini-sector payload.
     * @returns {Array<number>|null} Mini-sector times.
     */
    _miniSectorTimes(group)
    {
        if (!group)
        {
            return null;
        }

        return Array.isArray(group) ? group : group.time;
    }

    /**
     * Computes class-best mini-sector times for the focused vehicle's class.
     * @returns {Array<Array<number>>} Best mini-sector times for each sector split.
     */
    _getClassBestMiniSectors()
    {
        const best =
        [
            new Array(6).fill(-1),
            new Array(6).fill(-1),
            new Array(6).fill(-1)
        ];

        if (!this.standings || !this.vehicle)
        {
            return best;
        }

        for (const v of this.standings)
        {
            if (v.vehicle_class !== this.vehicle.vehicle_class || !v.mini_sector_best)
            {
                continue;
            }

            for (let s = 0; s < 3; s++)
            {
                const times = this._miniSectorTimes(v.mini_sector_best[s]);
                if (!times)
                {
                    continue;
                }

                for (let k = 0; k < 6; k++)
                {
                    if (IsValidTime(times[k]) && (best[s][k] < 0 || times[k] < best[s][k]))
                    {
                        best[s][k] = times[k];
                    }
                }
            }
        }

        return best;
    }

    /**
     * Updates the mini-sector strip colors for the focused car.
     */
    _updateMiniSectors()
    {
        for (let s = 0; s < 3; s++)
        {
            const blocks = this.miniBlocks[s];
            const current = this._miniSectorTimes(this.vehicle.mini_sector_current[s]);

            const classBest = this.classBestMiniSectors[s];
            const ownBest = this._miniSectorTimes(this.vehicle.mini_sector_best[s]) || [];

            if (!blocks || !current)
            {
                continue;
            }

            blocks.forEach((block, k) =>
            {
                let state = 'inactive';
                const t = current[k];

                if (IsValidTime(t))
                {
                    if (IsValidTime(classBest[k]) && t <= classBest[k] + 0.001)
                    {
                        state = 'purple';
                    }
                    else if (!IsValidTime(ownBest[k]) || t < ownBest[k])
                    {
                        state = 'green';
                    }
                    else
                    {
                        state = 'yellow';
                    }
                }

                this._setStateClass(block, SECTOR_STATES, state);
            });
        }
    }

    /**
     * Updates best-lap styling based on class-best ownership.
     * @param {{lap: number|null}} bestLap Best lap descriptor for the class.
     */
    _updateBestLap(bestLap)
    {
        if (!IsValidTime(this.vehicle.best_lap))
        {
            this._setStateClass(this.bestLapTime, LAP_STATES, '');
            return;
        }

        const isClassBest = bestLap.lap != null && Math.abs(bestLap.lap - this.vehicle.best_lap) < 0.001;
        this._setStateClass(this.bestLapTime, LAP_STATES, isClassBest ? 'lap-purple' : 'lap-green');
    }

    /**
     * Updates last-lap styling based on whether it beats the driver's best lap.
     */
    _updateLastLap()
    {
        if (!IsValidTime(this.vehicle.last_lap))
        {
            this._setStateClass(this.lastLapTime, LAP_STATES, '');
            return;
        }

        const isNewBest = !IsValidTime(this.vehicle.best_lap) || this.vehicle.last_lap <= this.vehicle.best_lap;
        this._setStateClass(this.lastLapTime, LAP_STATES, isNewBest ? 'lap-purple' : 'lap-yellow');
    }

    /**
     * Updates the live delta against the focused driver's best lap.
     */
    _updateDelta()
    {
        const delta = this.vehicle.telemetry?.delta;

        if (!Number.isFinite(delta))
        {
            this.deltaValue.textContent = '-.---';
            this._setStateClass(this.deltaValue, DELTA_STATES, '');
            return;
        }

        this.deltaValue.textContent = `${delta >= 0 ? '+' : '-'}${Math.abs(delta).toFixed(3)}`;

        const state = delta < 0 ? 'gaining' : delta > 0 ? 'losing' : '';
        this._setStateClass(this.deltaValue, DELTA_STATES, state);
    }

    /**
     * Updates tire compound and tire-age widgets.
     */
    _updateTires()
    {
        let laps = this.vehicle.laps;

        if (this.vehicle.pitstops.length > 0)
        {
            laps = laps - this.vehicle.pitstops[this.vehicle.pitstops.length - 1].lap;
            laps = Math.max(0, laps);
        }

        this.tyreAge.textContent = laps;
        this._updateTireIcon(this.tyreIcon);
    }

    /**
     * Renders the tire compound icon: the compound letter when all four tires match, otherwise a
     * 2x2 grid of colored dots (FL FR / RL RR) like the standings tower. Only rebuilt on change.
     * @param {Element} tireIconElement Tire icon element.
     */
    _updateTireIcon(tireIconElement)
    {
        const compounds = Array.isArray(this.vehicle.tire_compound) ? this.vehicle.tire_compound.slice(0, 4) : [];
        const key = compounds.join('|');

        if (key === this.tireIconKey)
        {
            return;
        }

        this.tireIconKey = key;

        if (compounds.length === 4 && HasOneTireCompound(this.vehicle))
        {
            tireIconElement.classList.remove('mixed');
            tireIconElement.textContent = compounds[0][0];
            this._setStateClass(tireIconElement, TIRE_ICON_STATES, compounds[0].toLowerCase());
        }
        else if (compounds.length === 4)
        {
            this._setStateClass(tireIconElement, TIRE_ICON_STATES, '');
            tireIconElement.classList.add('mixed');
            tireIconElement.replaceChildren(...compounds.map(compound =>
            {
                const dot = document.createElement('span');
                dot.className = 'tyre-dot';
                dot.style.backgroundColor = TireCompoundColor(compound);
                return dot;
            }));
        }
        else
        {
            tireIconElement.classList.remove('mixed');
            tireIconElement.textContent = '-';
            this._setStateClass(tireIconElement, TIRE_ICON_STATES, '');
        }
    }

    /**
     * Updates the remaining virtual energy (%) or, for cars without it, fuel (L).
     */
    _updateEnergy()
    {
        const telemetry = this.vehicle.telemetry;
        const ve = telemetry?.ve;
        const fuel = telemetry?.fuel;
        const hasVe = Number.isFinite(ve) && ve > 0;

        if (!hasVe && !Number.isFinite(fuel))
        {
            this.energyLabel.textContent = 'NRG';
            this.energyValue.textContent = '-';
            this.energyFill.style.width = '0%';
            this._setStateClass(this.energyWrap, ENERGY_STATES, '');
            this._setStateClass(this.energyValue, ENERGY_STATES, '');
            return;
        }

        const amount = hasVe ? ve : fuel;
        const state = amount < 10 ? 'critical' : amount < 30 ? 'low' : '';

        this.energyLabel.textContent = hasVe ? 'NRG' : 'FUEL';
        this.energyValue.textContent = amount.toFixed(0) + (hasVe ? '%' : 'L');
        this.energyFill.style.width = Math.max(0, Math.min(100, amount)) + '%';

        this._setStateClass(this.energyWrap, ENERGY_STATES, state);
        this._setStateClass(this.energyValue, ENERGY_STATES, state);
    }

    /**
     * Updates timing, sector, mini-sector, energy, and tire information.
     */
    _updateTelemetry()
    {
        const bestSectors = GetBestSectors(this.standings, this.vehicle.vehicle_class);
        const bestLap = GetBestLapTime(this.standings, this.vehicle.vehicle_class);

        this.classBadge.textContent = this.vehicle.vehicle_class ?? '';
        this.driverName.textContent = this.vehicle.driver ?? '';
        this.carNumber.textContent = this.vehicle.vehicle_number ? `#${this.vehicle.vehicle_number}` : '';
        this.element.style.setProperty('--hud-class-color', ColorFromVehicleClass(this.vehicle.vehicle_class));

        this.lastLapTime.textContent = LaptimeToString(this.vehicle.last_lap);
        this.gapToNext.textContent = this.vehicle.delta_to_next.toFixed(3);
        this.bestLapTime.textContent = LaptimeToString(this.vehicle.best_lap);
        this.gapToLeader.textContent = this.vehicle.delta_to_class_leader.toFixed(3);

        const current = this.vehicle.current_lap_sectors;
        const best = this.vehicle.best_lap_sectors;

        for (let i = 0; i < 3; i++)
        {
            const sector = `sector${i + 1}`;

            this.currentSectors[i].textContent = Sector2String(current[sector]);
            this.bestSectors[i].textContent = Sector2String(best[sector]);

            this._updateCurrentSector(this.currentSectors[i], current[sector], best[sector]);
            this._updateBestSector(this.bestSectors[i], best[sector], bestSectors[`S${i + 1}`]);
        }

        this._updateBestLap(bestLap);
        this._updateLastLap();
        this._updateDelta();
        this._updateMiniSectors();
        this._updateTires();
        this._updateEnergy();
    }

    /**
     * Refreshes the focused car's vehicle damage template coloring.
     */
    _updateDamage()
    {
        const vehicle = this.vehicle;

        if (this.svgNodes === null)
        {
            return;
        }

        const levels = vehicle.damage_levels;
        const bodyTier = this._tierFromPercent(this._number(vehicle.damage));

        let frontTier = bodyTier;
        let leftTier = bodyTier;
        let rightTier = bodyTier;
        let backTier = bodyTier;
        let wingTier = bodyTier;

        if (levels !== null)
        {
            const levelTier = index => this._tierFromLevel(levels[index]);

            // Front       : 0
            // Rear        : 4
            //
            // Front left  : 1
            // Left        : 2
            // Rear left   : 3
            //
            // Front right : 7
            // Right       : 6
            // Rear right  : 5

            frontTier = Math.max(levelTier(0), levelTier(1), levelTier(7));
            leftTier = levelTier(2);
            rightTier = levelTier(6);
            backTier = Math.max(levelTier(3), levelTier(4), levelTier(5));
            wingTier = this._tierFromLevel(vehicle.detached ? 3 : 0);
        }

        const body = this.svgNodes.body;
        this._paint(body.dmg_f, frontTier);
        this._paint(body.dmg_l, leftTier);
        this._paint(body.dmg_r, rightTier);
        this._paint(body.dmg_b, backTier);
        this._paint(body.dmg_wing, wingTier);

        const tires = vehicle.telemetry?.tires ?? [];

        this.svgNodes.wheels.forEach((wheel, i) =>
        {
            const tire = tires[i];
            this._paintWheel(wheel, tire?.detached === true, tire?.flat === true);
        });
    }

    /**
     * Normalizes an optional numeric field to a non-negative value.
     * @param {*} value Raw field value.
     * @returns {number} Non-negative damage value.
     */
    _number(value)
    {
        return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
    }

    /**
     * Converts a damage percentage into a severity tier.
     * @param {number} value Damage percentage.
     * @returns {number} 0 none, 1 light, 2 moderate, 3 heavy.
     */
    _tierFromPercent(value)
    {
        if (value <= 0) return 0;
        if (value >= 50) return 3;
        if (value >= 15) return 2;
        return 1;
    }

    /**
     * Converts an LMU dent severity value into a severity tier.
     * @param {*} value Raw dent severity (0 none, 1 light, 2+ heavy).
     * @returns {number} 0 none, 1 light, 2 moderate, 3 heavy.
     */
    _tierFromLevel(value)
    {
        const level = this._number(value);

        if (level >= 2) return 3;
        if (level > 0) return 1;
        return 0;
    }

    /**
     * Colors one wheel in the SVG template.
     * @param {Element} node SVG element to color.
     * @param {boolean} detached True if the wheel is detached.
     * @param {boolean} flat True if the wheel is flat.
     */
    _paintWheel(node, detached, flat)
    {
        if (!node)
        {
            return;
        }

        if (detached)
        {
            this._paint(node, 3);
        }
        else if (flat)
        {
            this._paint(node, 1);
        }
        else
        {
            this._paint(node, 0);
        }
    }

    /**
     * Applies a severity fill to one SVG region.
     * @param {Element} node SVG element to color.
     * @param {number} tier Severity tier.
     */
    _paint(node, tier)
    {
        if (!node) return;
        const fill = DAMAGE_REGION_FILLS[tier] ?? DAMAGE_REGION_FILLS[0];

        node.style.fill = fill.color;
        node.style.fillOpacity = String(fill.opacity);
    }

    /**
     * Refreshes the HUD for the current focused vehicle.
     */
    update()
    {
        if (this.standings == null || this.vehicle == null)
        {
            return;
        }

        this._updateTelemetry();
        this._updateGauges();
        this._updateDamage();
    }
}
