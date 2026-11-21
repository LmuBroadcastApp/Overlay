/**
 * @fileoverview Renders the per-wheel brake temperature, carcass temperature and wear.
 */

/** Wheel order used by the telemetry payload. */
const TIRE_WHEELS = ['fl', 'fr', 'rl', 'rr'];

/**
 * Displays a top-down car with the three tyre readings on the outer side of each wheel.
 */
class TirePanel
{
    /**
     * Creates a tire panel and subscribes to shared overlay state.
     * @param {string} selector CSS selector for the panel root element.
     * @param {StateManager} stateManager Shared state store.
     */
    constructor(selector, stateManager)
    {
        this.element = document.querySelector(selector);
        this.stateManager = stateManager;

        if (!this.element)
        {
            console.error(`TirePanel: Element ${selector} not found`);
            return;
        }

        this.vehicle = null;
        this.readouts = [];

        for (const wheel of TIRE_WHEELS)
        {
            const readout = this.element.querySelector(`.tire-readout-${wheel}`);

            this.readouts.push({
                brake: readout.querySelector('.tire-brake'),
                carcass: readout.querySelector('.tire-carcass'),
                wear: readout.querySelector('.tire-wear'),
                signature: ''
            });
        }

        this.stateManager.subscribe(this.handleStateChange.bind(this));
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
     * Maps a temperature to a blue (cold) to red (hot) hue.
     * @param {number} value Temperature in Celsius.
     * @param {number} cold Temperature at the blue end.
     * @param {number} hot Temperature at the red end.
     * @returns {number} Hue in the [0, 210] range.
     */
    _temperatureHue(value, cold, hot)
    {
        const ratio = Math.min(1, Math.max(0, (value - cold) / (hot - cold)));
        return 210 * (1 - ratio);
    }

    /**
     * Builds a CSS color for a hue.
     * @param {number} hue Hue in degrees.
     * @returns {string} CSS color string.
     */
    _color(hue)
    {
        return `hsl(${Math.round(hue)}, 90%, 62%)`;
    }

    /**
     * Checks whether a temperature is a real reading. The game sends 0 K (-273.15 °C)
     * when a wheel has no data, so those values are treated as unavailable.
     * @param {number} value Temperature in Celsius.
     * @returns {boolean} True when the value can be displayed.
     */
    _hasTemperature(value)
    {
        return Number.isFinite(value) && value > -100;
    }

    /**
     * Formats a temperature reading.
     * @param {number} value Temperature in Celsius.
     * @returns {string} Formatted temperature or a dash.
     */
    _formatTemperature(value)
    {
        return this._hasTemperature(value) ? `${Math.round(value)}°` : '-';
    }

    /**
     * Refreshes the four tire readouts for the current focused car.
     */
    update()
    {
        if (this.vehicle == null)
        {
            return;
        }

        const tires = this.vehicle.telemetry?.tires;

        for (let i = 0; i < this.readouts.length; i++)
        {
            const readout = this.readouts[i];
            const tire = Array.isArray(tires) ? tires[i] : null;

            const brake = tire?.brake_temp;
            const carcass = tire?.carcass_temperature;
            const wear = tire?.wear;

            const brakeText = this._formatTemperature(brake);
            const carcassText = this._formatTemperature(carcass);
            const wearText = Number.isFinite(wear) ? `${Math.round((1 - Math.min(1, Math.max(0, wear))) * 100)}%` : '-';

            const brakeColor = this._hasTemperature(brake) ? this._color(this._temperatureHue(brake, 100, 800)) : '';
            const carcassColor = this._hasTemperature(carcass) ? this._color(this._temperatureHue(carcass, 50, 140)) : '';
            const wearColor = Number.isFinite(wear) ? this._color(140 * Math.min(1, Math.max(0, wear))) : '';

            const signature = `${brakeText}|${carcassText}|${wearText}|${brakeColor}|${carcassColor}|${wearColor}`;

            if (readout.signature === signature)
            {
                continue;
            }

            readout.signature = signature;

            readout.brake.textContent = brakeText;
            readout.carcass.textContent = carcassText;
            readout.wear.textContent = wearText;

            readout.brake.style.color = brakeColor;
            readout.carcass.style.color = carcassColor;
            readout.wear.style.color = wearColor;
        }
    }
}
