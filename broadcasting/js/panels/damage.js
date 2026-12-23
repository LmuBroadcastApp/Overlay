/**
 * @fileoverview Renders the focused vehicle's damage on a car template.
 */

/** @brief Fill styles for the SVG damage regions, keyed by severity tier. */
const DAMAGE_REGION_FILLS =
{
    1: { color: '#facc15', opacity: 0.78 },
    2: { color: '#f97316', opacity: 0.85 },
    3: { color: '#ef4444', opacity: 0.90 }
};

/**
 * Displays aero, body, suspension and brake damage with the GT3 car template
 * and severity-based regional coloring.
 */
class DamagePanel
{
    /**
     * Creates a damage panel and subscribes to shared overlay state.
     * @param {string} selector CSS selector for the panel root element.
     * @param {StateManager} stateManager Shared state store.
     */
    constructor(selector, stateManager)
    {
        this.element = document.querySelector(selector);
        this.stateManager = stateManager;

        if (!this.element)
        {
            console.error(`DamagePanel: Element ${selector} not found`);
            return;
        }

        this.vehicle = null;
        this.svgNodes = null;
        this.lastState = '';

        this.stateManager.subscribe(this.handleStateChange.bind(this));
        this._loadTemplate();
    }

    /**
     * Stores the focused vehicle whenever standings change.
     * @param {string} key Updated state key.
     * @param {*} value Updated value.
     */
    handleStateChange(key, value)
    {
        if (key === 'standings')
        {
            this.vehicle = StandingsGetFocus(value);
        }
    }

    /**
     * Loads the SVG template and injects it inline so its regions can be colored.
     */
    _loadTemplate()
    {
        const container = this.element.querySelector('.damage-panel-vehicle');

        if (!container)
        {
            return;
        }

        fetch('../shared/img/misc/gt3-dmg.svg')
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
                container.replaceChildren(svg);

                const corners = 
                [
                    'fl', 'fr',
                    'rl', 'rr'
                ];

                this.svgNodes =
                {
                    body:
                    {
                        dmg_front: svg.querySelector('#dmg_front'),
                        dmg_l: svg.querySelector('#dmg_l'),
                        dmg_r: svg.querySelector('#dmg_r'),
                        dmg_b: svg.querySelector('#dmg_b'),
                        dmg_wing: svg.querySelector('#dmg_wing')
                    },
                    wheels: corners.map(corner => svg.querySelector(`#wheel_${corner}`)),
                    dampers: corners.map(corner => svg.querySelector(`#damper_${corner}1`)),
                    discs: corners.map(corner => svg.querySelector(`#disc_${corner}1`))
                };

                this.lastState = '';
                this.update();
            })
            .catch(error => console.error('DamagePanel: Failed to load vehicle template', error));
    }

    /**
     * Refreshes the template regions and damage values for the current focused car.
     */
    update()
    {
        if (this.vehicle === null || this.svgNodes === null)
        {
            return;
        }

        const vehicle = this.vehicle;
        const levels = vehicle.damage_levels;
        const damage = this._number(vehicle.damage);
        const bodyTier = this._tierFromPercent(damage);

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
        this._paint(body.dmg_front, frontTier);
        this._paint(body.dmg_l, leftTier);
        this._paint(body.dmg_r, rightTier);
        this._paint(body.dmg_b, backTier);
        this._paint(body.dmg_wing, wingTier);

        let tire_idx = 0;
        for (const wheel of this.svgNodes.wheels)
        {
            let detached = this.vehicle.telemetry.tires[tire_idx].detached;
            let flat = this.vehicle.telemetry.tires[tire_idx].flat;

            this._paintWheel(wheel, detached, flat);
            tire_idx++;
        }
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
     * 
     * @param {*} node SVG element to color.
     * @param {boolean} detached True if the wheel is detached, false otherwise.
     * @param {boolean} flat True if the wheel has a puncher, false otherwise.
     */
    _paintWheel(node, detached, flat)
    {
        if (!node)
        {
            return
        }
        
        if (detached)
        {
            const fill = DAMAGE_REGION_FILLS[3];
            node.style.fill = fill ? fill.color : 'transparent';
            node.style.fillOpacity = fill ? String(fill.opacity) : '0';
        }
        else if (flat)
        {
            const fill = DAMAGE_REGION_FILLS[1];
            node.style.fill = fill ? fill.color : 'transparent';
            node.style.fillOpacity = fill ? String(fill.opacity) : '0';
        }
        else
        {
            node.style.fill = 'transparent';
            node.style.fillOpacity = '0';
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
        const fill = DAMAGE_REGION_FILLS[tier];

        node.style.fill = fill ? fill.color : 'transparent';
        node.style.fillOpacity = fill ? String(fill.opacity) : '0';
    }
}
