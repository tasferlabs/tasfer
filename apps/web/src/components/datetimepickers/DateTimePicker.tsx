import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar, X } from 'lucide-react';
import { DateTime } from 'luxon';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { DateTimeInputGroup } from './DateTimeInputGroup';
import { DateTimePickerOverlay } from './DateTimePickerOverlay';
import { getLuxon, toNumberOrNull } from './utils';
import { formatDatePreferred, formatTimePreferred } from '@/lib/dateTimePreferences';

type BaseProp = {
  value: string | null;
  label?: string;
  fullWidth?: boolean;
  required?: boolean;
  disabled?: boolean;
  onBlur?: () => void;
  helperText?: React.ReactNode;
  error?: boolean;
  className?: string;
  size?: 'small' | 'medium';
  maxDate?: string | null;
  minDate?: string | null;
  timezone: string;
  onChange: (value: string | null) => void;
  /**
   * `field` (default) is the typed field with its calendar button. `row` is a
   * list row for a phone card: the label at the start, the value in grey at the
   * end, and a tap opens the picker. Put it straight inside a `list-card`.
   */
  variant?: 'field' | 'row';
  /** Row only: shown at the end instead of the formatted value. */
  valueLabel?: React.ReactNode;
  /**
   * Row only: an icon at the start of the row, before the label. Pass a bare
   * icon element; the shared `list-row` sizes and colours it. Give it
   * `hidden material:block` to show it on the Material look only.
   */
  icon?: React.ReactNode;
};

type DateProp = BaseProp & {
  type: 'date';
};

type DateTimeProp = BaseProp & {
  type: 'datetime';
};

type TimeProp = BaseProp & {
  type: 'time';
};

export type DateTimePickerProp = DateProp | DateTimeProp | TimeProp;

const EgDateTimePicker = React.forwardRef(
  (
    {
      value,
      onChange,
      type,
      label,
      fullWidth = false,
      required,
      disabled,
      onBlur,
      helperText,
      error,
      className,
      size = 'medium',
      maxDate: maxDateProp = '9999-12-31',
      minDate: minDateProp = '0001-01-01',
      timezone,
      variant = 'field',
      valueLabel,
      icon,
    }: DateTimePickerProp,
    ref
  ) => {
    const maxDate = maxDateProp || '9999-12-31';
    const minDate = minDateProp || '0001-01-01';
    const computeValue = value || null;

    function exceedsMaxDate(value: string | null, maxDate: string) {
      if (!value) return false;
      const date = DateTime.fromISO(value);
      return date.toMillis() > DateTime.fromISO(maxDate).toMillis();
    }
    function exceedsMinDate(value: string | null, minDate: string) {
      if (!value) return false;
      const date = DateTime.fromISO(value);
      return date.toMillis() < DateTime.fromISO(minDate).toMillis();
    }
    function handleChange(argValue: string | null, override = false) {
      if (computeValue !== argValue) {
        let newArgValue = argValue;
        if (override) {
          if (exceedsMaxDate(argValue, maxDate)) {
            newArgValue = maxDate;
          }
          if (exceedsMinDate(argValue, minDate)) {
            newArgValue = minDate;
          }
        }
        onChange(newArgValue);
        if (!override) {
          return;
        }

        const { parsedYear, parsedMonth, parsedDay, parsedHour, parsedMinute } = parseValues(newArgValue, timezone);
        setSelectedYear(parsedYear);
        setSelectedMonth(parsedMonth);
        setSelectedDay(parsedDay);
        setSelectedHour(parsedHour);
        setSelectedMinute(parsedMinute);
      }
    }

    const { t } = useTranslation();
    const id = useId();
    const inputRef = useRef<HTMLInputElement>(null);
    const [datePickerOpen, setDatePickerOpen] = useState(false);

    const parseValues = useCallback(
      (computeValue: string | null, timezone: string | null) => {
        if (!computeValue || !timezone)
          return {
            parsedYear: '',
            parsedMonth: '',
            parsedDay: '',
            parsedHour: '',
            parsedMinute: '',
          };
        const luxonValue = getLuxon(computeValue, timezone);

        return {
          parsedYear: toNumberOrNull(luxonValue.year.toString())?.toString().padStart(4, '0') || '',
          parsedMonth: toNumberOrNull(luxonValue.month.toString())?.toString().padStart(2, '0') || '',
          parsedDay: toNumberOrNull(luxonValue.day.toString())?.toString().padStart(2, '0') || '',
          parsedHour: toNumberOrNull(luxonValue.hour.toString())?.toString().padStart(2, '0') || '',
          parsedMinute: toNumberOrNull(luxonValue.minute.toString())?.toString().padStart(2, '0') || '',
        };
      },
      [computeValue, timezone]
    );

    const { parsedYear, parsedMonth, parsedDay, parsedHour, parsedMinute } = useMemo(
      () => parseValues(computeValue, timezone),
      [computeValue, timezone, parseValues]
    );
    const [selectedYear, setSelectedYear] = useState(() => parsedYear);
    const [selectedMonth, setSelectedMonth] = useState(() => parsedMonth);
    const [selectedDay, setSelectedDay] = useState(() => parsedDay);
    const [selectedHour, setSelectedHour] = useState(() => parsedHour);
    const [selectedMinute, setSelectedMinute] = useState(() => parsedMinute);

    const isSyncingFromProps = useRef(false);
    const handleChangeRef = useRef(handleChange) as MutableRefObject<typeof handleChange>;
    handleChangeRef.current = handleChange;
    const latestValueRef = useRef(computeValue);
    useEffect(() => {
      latestValueRef.current = computeValue;
    }, [computeValue]);

    // Mirror of the fields for the prop sync below, which must not depend on them.
    const selectedRef = useRef({ selectedYear, selectedMonth, selectedDay, selectedHour, selectedMinute });
    selectedRef.current = { selectedYear, selectedMonth, selectedDay, selectedHour, selectedMinute };

    useEffect(() => {
      // A value that matches what is being typed is our own edit coming back.
      // Writing its padded form ("2" → "0002") would fill the field and block
      // the next digit, so only an outside change rewrites the fields.
      const current = selectedRef.current;
      const same = (typed: string, parsed: string) => toNumberOrNull(typed) === toNumberOrNull(parsed);
      if (
        same(current.selectedYear, parsedYear) &&
        same(current.selectedMonth, parsedMonth) &&
        same(current.selectedDay, parsedDay) &&
        same(current.selectedHour, parsedHour) &&
        same(current.selectedMinute, parsedMinute)
      ) {
        return;
      }
      isSyncingFromProps.current = true;
      setSelectedYear(parsedYear);
      setSelectedMonth(parsedMonth);
      setSelectedDay(parsedDay);
      setSelectedHour(parsedHour);
      setSelectedMinute(parsedMinute);
    }, [parsedYear, parsedMonth, parsedDay, parsedHour, parsedMinute]);

    useEffect(() => {
      if (isSyncingFromProps.current) {
        isSyncingFromProps.current = false;
        return;
      }
      // Hold a half-typed year back so "2026" doesn't save years 2, 20 and 202
      // on the way; blur pads a short year, which then saves.
      if (type !== 'time' && selectedYear !== '' && selectedYear.length < 4) return;
      const yearNum = toNumberOrNull(selectedYear);
      const monthNum = toNumberOrNull(selectedMonth);
      const dayNum = toNumberOrNull(selectedDay);
      const hourNum = toNumberOrNull(selectedHour);
      const minuteNum = toNumberOrNull(selectedMinute);
      if (type === 'date' && yearNum !== null && monthNum !== null && dayNum !== null) {
        handleChangeRef.current(
          DateTime.fromObject(
            { year: yearNum, month: monthNum, day: dayNum },
            { zone: timezone }
          ).toISODate()
        );
      } else if (type === 'datetime' && yearNum !== null && monthNum !== null && dayNum !== null) {
        handleChangeRef.current(
          DateTime.fromObject(
            { year: yearNum, month: monthNum, day: dayNum, hour: hourNum ?? undefined, minute: minuteNum ?? undefined },
            { zone: timezone }
          ).toISO()
        );
      } else if (type === 'time' && hourNum !== null && minuteNum !== null) {
        handleChangeRef.current(
          DateTime.fromObject({ hour: hourNum, minute: minuteNum }, { zone: timezone }).toISOTime({
            includeOffset: true,
          })
        );
      } else if (
        (type === 'date' && yearNum === null && monthNum === null && dayNum === null) ||
        (type === 'time' && hourNum === null && minuteNum === null) ||
        (type === 'datetime' &&
          ((yearNum === null && monthNum === null && dayNum === null) || (hourNum === null && minuteNum === null)))
      ) {
        handleChangeRef.current(null);
      }
    }, [selectedYear, selectedMonth, selectedDay, selectedHour, selectedMinute, timezone, type]);

    const incrementValue = useCallback(
      (granularity: keyof DateTime<boolean>, value: number) => {
        const currentValue = latestValueRef.current;
        const luxonValue = currentValue
          ? getLuxon(currentValue, timezone).plus({ [granularity]: value })
          : DateTime.now().setZone(timezone).startOf('day');

        let newValue: string | null;
        if (type === 'date') {
          newValue = luxonValue.toISODate();
        } else if (type === 'datetime') {
          newValue = luxonValue.toISO();
        } else {
          newValue = luxonValue.toISOTime({ includeOffset: true });
        }

        // Update ref synchronously so rapid key presses see the latest value
        latestValueRef.current = newValue;
        handleChangeRef.current(newValue, true);
      },
      [timezone, type]
    );

    const overlay = (
      <DateTimePickerOverlay
        open={datePickerOpen}
        onClose={() => setDatePickerOpen(false)}
        selectedYear={selectedYear}
        selectedMonth={selectedMonth}
        selectedDay={selectedDay}
        setSelectedYear={setSelectedYear}
        setSelectedMonth={setSelectedMonth}
        setSelectedDay={setSelectedDay}
        selectedHour={selectedHour}
        selectedMinute={selectedMinute}
        setSelectedHour={setSelectedHour}
        setSelectedMinute={setSelectedMinute}
        value={computeValue}
        id={id}
        timezone={timezone}
        type={type}
        maxDate={maxDate}
        minDate={minDate}
      />
    );

    if (variant === 'row') {
      return (
        <>
          <button
            type="button"
            ref={ref as React.Ref<HTMLButtonElement>}
            className={cn('list-row', className)}
            disabled={disabled}
            aria-haspopup="dialog"
            aria-expanded={datePickerOpen}
            onClick={() => setDatePickerOpen(true)}
            onBlur={onBlur}
          >
            {icon}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {/* Material: what a row says at its end is 14/20. */}
            <span className="min-w-0 shrink truncate text-muted-foreground tabular-nums material:text-[14px] material:leading-5">
              {valueLabel ?? formatRowValue(computeValue, timezone, type) ?? t('calendar.noDate', 'No date')}
            </span>
          </button>
          {overlay}
        </>
      );
    }

    return (
      <div className={cn(fullWidth ? 'w-full' : 'w-fit', className)} ref={ref as React.Ref<HTMLDivElement>}>
        <div
          className={cn(
            // The same box as the shared text field: page colour inside a
            // panel, hairline border, 32px (44px on a phone).
            'flex items-center gap-2 rounded-(--radius-field) border border-input bg-background px-(--field-px) cursor-text relative',
            'transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring',
            error && 'border-destructive aria-invalid:ring-destructive/20',
            size === 'small' ? 'h-(--field-h)' : 'h-10 mobile:h-11'
          )}
          onClick={() => inputRef.current?.focus()}
        >
          {label && (
            <label
              htmlFor={id}
              className={cn(
                'absolute top-0 start-2 z-10 -translate-y-1/2 bg-background px-1 rounded',
                'text-muted-foreground font-medium',
                size === 'small' ? 'text-xs' : 'text-sm'
              )}
            >
              {label}
            </label>
          )}
          <div className="flex items-center gap-2">
            <DateTimeInputGroup
              selectedYear={selectedYear}
              selectedMonth={selectedMonth}
              selectedDay={selectedDay}
              selectedHour={selectedHour}
              selectedMinute={selectedMinute}
              setSelectedYear={setSelectedYear}
              setSelectedMonth={setSelectedMonth}
              setSelectedDay={setSelectedDay}
              setSelectedHour={setSelectedHour}
              setSelectedMinute={setSelectedMinute}
              incrementValue={incrementValue}
              ref={inputRef}
              required={required}
              disabled={disabled}
              onBlur={onBlur}
              type={type}
              size={size}
            />
          </div>
          <div className="flex items-center ms-auto">
            {/* A required value can't be cleared, so it offers no Clear. */}
            {!required && (
            <Button
              type="button"
              variant="ghost"
              size={size === 'small' ? 'icon-xs' : 'icon-sm'}
              disabled={disabled}
              aria-label={t('common.clear', 'Clear')}
              onClick={() => {
                handleChange(null);
                setSelectedYear('');
                setSelectedMonth('');
                setSelectedDay('');
                setSelectedHour('');
                setSelectedMinute('');
              }}
            >
              <X className={size === 'small' ? 'size-4' : 'size-5'} />
            </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size={size === 'small' ? 'icon-xs' : 'icon-sm'}
              disabled={disabled}
              aria-label={t('calendar.openCalendar', 'Open calendar')}
              aria-haspopup="dialog"
              aria-expanded={datePickerOpen}
              onClick={() => setDatePickerOpen(true)}
            >
              <Calendar className={size === 'small' ? 'size-4' : 'size-5'} />
            </Button>
          </div>
        </div>
        {overlay}
        {React.isValidElement(helperText) ? (
          helperText
        ) : typeof helperText === 'string' && !!helperText ? (
          <p className={cn('mt-1 text-sm text-start', error ? 'text-destructive' : 'text-muted-foreground')}>
            {helperText}
          </p>
        ) : null}
      </div>
    );
  }
);

/** "Mon, Dec 7 · 13:00", in the reader's own date and time settings. */
function formatRowValue(value: string | null, timezone: string, type: 'date' | 'datetime' | 'time'): string | null {
  if (!value) return null;
  const luxon = getLuxon(value, timezone);
  if (!luxon.isValid) return null;
  // The wall clock of the display zone, as a local Date the formatters can read.
  const wall = new Date(luxon.year, luxon.month - 1, luxon.day, luxon.hour, luxon.minute);
  const date = formatDatePreferred(wall, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = formatTimePreferred(wall, { hour: 'numeric', minute: '2-digit' });
  if (type === 'date') return date;
  if (type === 'time') return time;
  return `${date} · ${time}`;
}

export default React.memo(EgDateTimePicker);
