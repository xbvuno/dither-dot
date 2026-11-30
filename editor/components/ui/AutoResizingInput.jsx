import { useEffect, useRef, useState, useId } from "react"

function formatVal(v, step) {
    if (v === undefined || v === null || v === '') return '';
    const num = Number(v);
    if (Number.isNaN(num)) return String(v);
    const numStep = Number(step);
    if (!Number.isNaN(numStep) && numStep >= 1) {
        return String(Math.round(num));
    }
    // Round to max 3 decimal digits and strip trailing zeroes
    return String(Number(num.toFixed(3)));
}

/**
 * Snaps a typed number to the step grid and checks it against [min, max].
 * Returns the snapped number, or null when it is not a finite in-range value.
 */
function snapToRange(num, min, max, step) {
    if (!Number.isFinite(num)) return null
    const numMin = Number(min)
    const numMax = Number(max)
    const numStep = Number(step)

    let stepped = num
    if (numStep > 0) {
        stepped = (numMin < 0 && numMax > 0)
            ? Math.round(num / numStep) * numStep
            : Math.round((num - numMin) / numStep) * numStep + numMin
    }
    const steppedNum = Math.round(stepped * 1e10) / 1e10

    if (!Number.isFinite(steppedNum)) return null
    if (Number.isFinite(numMin) && steppedNum < numMin) return null
    if (Number.isFinite(numMax) && steppedNum > numMax) return null
    return steppedNum
}

export default function AutoResizingInput({ min, max, step, value: externalValue, onChange, label, 'aria-label': ariaLabelProp, name, id, disabled = false }) {
    const generatedId = useId()
    const ariaLabel = ariaLabelProp || label || name || 'Numeric input'
    const inputName = name || (label ? label.toLowerCase().replace(/\s+/g, '-') : 'numeric-input')
    const inputId = id || `input-${inputName}-${generatedId.replace(/:/g, '')}`
    const [draftValue, setDraftValue] = useState(formatVal(externalValue, step))
    const [isValid, setIsValid] = useState(true)
    const [isEditing, setIsEditing] = useState(false)

    const inputRef = useRef(null)
    const lastValidRef = useRef(formatVal(externalValue, step))
    const invalidTimerRef = useRef(null)
    const externalString = formatVal(externalValue, step)
    const displayedValue = isEditing ? draftValue : externalString

    // ---- cleanup timer on unmount ----
    useEffect(() => {
        return () => {
            if (invalidTimerRef.current)
                clearTimeout(invalidTimerRef.current)
        }
    }, [])

    // ---- helper: revert ----
    // Only the display is reverted: the store already holds the last valid value
    // (every valid keystroke was sent), and re-sending it could overwrite a newer
    // value set elsewhere or one outside a range that has since shrunk.
    function revertToLastValid() {
        invalidTimerRef.current = null
        setDraftValue(lastValidRef.current)
        setIsEditing(false)
        setIsValid(true)
    }

    function startRevertTimer() {
        if (invalidTimerRef.current)
            clearTimeout(invalidTimerRef.current)

        invalidTimerRef.current = setTimeout(
            revertToLastValid,
            2000
        )
    }

    const updateLastValidFromExternal = () => {
        const steppedNum = snapToRange(Number(externalValue), min, max, step)
        if (steppedNum === null) {
            return false
        }

        lastValidRef.current = formatVal(steppedNum, step)
        return true
    }

    function handleFocus() {
        updateLastValidFromExternal()
        setDraftValue(externalString)
        setIsEditing(true)
        setIsValid(true)
    }

    function handleBlur() {
        if (invalidTimerRef.current) {
            clearTimeout(invalidTimerRef.current)
            invalidTimerRef.current = null
        }

        setIsEditing(false)

        if (!isValid) {
            setDraftValue(lastValidRef.current)
            setIsValid(true)
        }
    }

    function handleInputChange(e) {
        const input = e.target
        const newValue = input.value
        setDraftValue(newValue)

        if (newValue === '-' || newValue === '-.' || newValue === '.') {
            if (invalidTimerRef.current) {
                clearTimeout(invalidTimerRef.current)
                invalidTimerRef.current = null
            }
            setIsValid(true)
            return
        }

        // Empty, '1e9', NaN, out of range: shown as invalid, never sent to the store.
        const steppedNum = newValue.trim() === ''
            ? null
            : snapToRange(input.valueAsNumber, min, max, step)

        if (steppedNum === null) {
            setIsValid(false)
            startRevertTimer()
            return
        }

        const steppedStr = formatVal(steppedNum, step)

        if (steppedStr !== newValue)
            setDraftValue(steppedStr)

        if (invalidTimerRef.current) {
            clearTimeout(invalidTimerRef.current)
            invalidTimerRef.current = null
        }

        setIsValid(true)
        lastValidRef.current = steppedStr

        onChange?.(steppedNum)
    }

    return (
        <input
            ref={inputRef}
            type="number"
            name={inputName}
            id={inputId}
            min={min}
            max={max}
            step={step}
            value={displayedValue}
            onChange={handleInputChange}
            onFocus={handleFocus}
            onBlur={handleBlur}
            aria-invalid={!isValid}
            aria-label={ariaLabel}
            disabled={disabled}
        />
    )
}