# EFIGenie programs

Start with [Bench.efig](../examples/Bench.efig). It reads elapsed time and
looks up a value on a ramp. Change the middle table cell to `0.75` to see
a different result at one second. It has no output pins.

From EFIGenieEditor with dependencies installed, run these commands using Node 22 or later.

```sh
npm run efig -- validate examples/Bench.efig
npm run efig -- analyze examples/Bench.efig
npm run efig -- compile examples/Bench.efig Bench.bin
npm run efig -- decompile Bench.bin Recovered
npm run efig -- compile Recovered/Program.efig Recovered.bin
```

`compile` produces a configuration binary including variable metadata.
`analyze` reports actual binary sizes and operation and variable counts.
It does not measure runtime RAM, pin routing or available board services.
The firmware validates the loaded program and allocates its state.

## Editor

* **File → New Engine** and **New Expander** select a starting template.
  The target selects the board and its binary layout. Save the GUI tune as
  JSON to reopen its controls. Older saves use the board's default template.
* **File → Export IR** offers `Program.efig` and, when needed, `Data.json`.
  Save the files together. The program includes grouped variable declarations
  and aliases. Tables can share one axis in the data file. Each instruction
  still carries its data in the compiled image.
* **File → Decompile Binary** reads a version 5 tune `.bin`, checks both CRCs
  and exports editable IR. The first eight bytes identify the target and
  processor layout. The decoder uses those bytes before reading any words.
  It checks that the recovered program recompiles to the same executable
  bytes. Recovery preserves the operations, bindings, phase order, variables
  and calibration data. Literal inputs appear as explicit startup constants.
  Comments, GUI preferences, inactive settings and original file boundaries
  are absent from the binary. Save the GUI project separately.
* Edit the files in a text editor. **File → Compile IR** accepts all the
  project files in one selection and downloads a binary. **Burn IR** takes
  the same selection and asks for confirmation before writing to the
  selected matching board. Both leave the open GUI tune alone. The normal
  **Burn** button always builds the GUI tune. IR edits stay in the text files.

Use matching version 5 firmware and recompile saved projects. The editor
supports the target names `E78`, `Purple_Pill_W806` and `ESP32C6_Expander`.
A board needs a version 5 loader before it can run the resulting tune.

## Writing a program

```efig
target E78
Enabled:bool

on Startup, Loop {
    Tick = GetTick()
}

on Startup {
    Enabled = StaticVariable { Value: true }
}

on Loop {
    Condition {
        Child: Group {
            Seconds = TicksToSeconds(Tick)
            Adjusted = Add(Seconds, 0.25)
        }
    }(Enabled)
}
```

All roots are initialized once. Startup runs matching blocks in source order
after a successful load. Each subsequent loop runs matching blocks in source
order. A shared block has one copy of its operations and state. Up to 16
blocks fit, counting any implicit block for literal inputs.

Use the firmware operation name without `Operation_`. Put named configuration
fields in braces, inputs in parentheses, and outputs before `=`. Multiple
outputs are comma-separated, as in `RPM, Sequential, Synced = EngineParameters(Position)`.
Use `//` or `/* ... */` for comments. Put each declaration on its own line.
Indent children under their parent. A parent may appear more than once.

```efig
CurrentTick:tick
EngineParameters
    EngineSpeed[RPM]
    CrankPositionRecord:Record "Crank Position"
    ManifoldAbsolutePressure = Inputs.MAP
Inputs
    MAPVoltage[V] "MAP"
    MAP[Bar]
```

Use qualified names such as `EngineParameters.EngineSpeed` inside operations.
Aliases can point forward and chain. The compiler assigns one-based IDs to
root variables first, then to variables grouped by parent in order of first
appearance. Within a parent it keeps declaration order. Headings and aliases
take no IDs. Outputs used without a declaration are added automatically.
Declarations supply no initial value and never insert casts.

The compiler compresses the same declaration text for variable metadata.
A grouped variable's label defaults to its last component with spaces at
lowercase-to-uppercase transitions. A quoted label overrides the default,
and an empty label hides scratch storage from the dashboard. Units and types
distinguish signals that share a label. Here a reference to `Inputs.MAP`
in Bar and the manifold pressure alias select the same variable.

The compiler creates `Package` instructions for bindings. A bare child
forwards its full signature to the parent. Use `_` to forward one argument
while binding others, as in `Speed = CANParseData { Fields: @SpeedFields }(_)`
inside `CANReadData.OnReceive`. Every root must have all arguments bound.
Numeric and boolean input literals become shared constants initialized at
startup. Use `StaticVariable { Type: "FLOAT", Value: 1 }` to force a storage
type. Use a quoted decimal with explicit `"INT64"` or `"UINT64"` for integers
outside JavaScript's exact range.

```efig
target E78
data "Data.json"

RPM[RPM]
Load[kPa]

on Loop {
    VE = 2AxisTable { XAxis: @RPMs, YAxis: @Loads, Table: @VECells }(RPM, Load)
}
```

Add operations that populate `RPM` and `Load` before the lookup for live readings.
In `Data.json`, table cells use X as the fastest-changing index.

```json
{
    "RPMs": [1000, 2000],
    "Loads": [40, 80],
    "VECells": [0.72, 0.76, 0.84, 0.87]
}
```

The [operation registry](../src/IR/operations.js) lists supported names, IDs,
configuration fields and bindings. In a signature `o` means a return and
`i` means an input. The parser and GUI both feed the same compiler. The ECU
only reads the resulting binary.

## Selection, edges and sample windows

`Select(condition, whenTrue, whenFalse)` copies the selected variable with
its original type. Both inputs are already evaluated. Use `Condition` to
skip execution of an operation or group.

`Minimum(a, b)`, `Maximum(a, b)` and `Clamp(value, lower, upper)` return the
selected operand with its original type. Ties retain the first operand.
NaN propagates and reversed clamp limits return NaN. `IsFinite(value)`
accepts finite numbers and booleans. `Absolute(value)` preserves numeric
width, using unsigned magnitude for the most negative signed integer.

`RisingEdge(input)` and `FallingEdge(input)` return false on the first
call and pulse true for one call on the requested transition.

```efig
Valid = IsFinite(TPS)
Recovered = RisingEdge(Valid)
Signal = Select(Valid, TPS, Fallback)
Mean = MovingAverage { SampleCount: 4 }(Signal)
Low = MovingMinimum { SampleCount: 4 }(Signal)
High = MovingMaximum { SampleCount: 4 }(Signal)
From, To = MaximumDelta { SampleCount: 8 }(Signal)
Change = Subtract(To, From)
```

Each window consumes one float sample per execution. Gate the group or run
it at the sampling event to avoid counting repeated readings. The window
uses the available samples during startup. A nonfinite sample clears the
window and returns NaN on each output. Each instruction reserves four
bytes per sample in the state arena plus fixed bookkeeping.

`SampleCount` is a positive 16-bit integer. `MaximumDelta` requires at
least two slots and returns the adjacent pair with the greatest signed
change. Ties favor the newest pair. A falling trace can return a negative
change. The first call returns the input twice.

## Completed pulse feedback

`EngineScheduleInjection` and `EngineScheduleIgnition` return the on and
off ticks of the latest completed pulse on the output. These two outputs
previously described scheduled times. They start at `0, 0` and hold the
last pair through an active pulse or cancellation. A pulse that finishes
after disabling the output is still reported on a subsequent call. If
several pulses complete between calls, only the latest pair is available.

E78 uses eTPU captures in the synchronized timer timebase. Software
schedulers use the timer callback execution ticks. Both are 32-bit
wrapping timestamps. An individual edge at tick zero is valid.

Initialize `LastClose` to the scheduler's startup value. Run the comparison
after the scheduler writes its ticks and before copying the new value.

```efig
on Startup {
    LastClose = StaticVariable { Type: "UINT32", Value: 0 }
}

on Loop {
    // Run the scheduler here to populate OpenTick and CloseTick.
    NewPulse = NotEqual(LastClose, CloseTick)
    LastClose = Copy(CloseTick)
    WidthTicks = TickDifference(CloseTick, OpenTick)
    WidthSeconds = TicksToSeconds(WidthTicks)
}
```

`Copy(input)` assigns the current value and type to the destination.
The destination holds that snapshot until the next assignment. When
migrating from `Previous`, initialize the destination explicitly and move
the copy after the last use of the old value, or before the producer
updates the input. Recompile the edited program for the new firmware.

`TickDifference(end, start)` subtracts two unsigned 32-bit ticks modulo
2³² without reading a clock. The elapsed time must be under one full
timer period. Use `DeltaTime` for elapsed seconds between successive calls.

## Engine revolutions and cycles

```efig
Revolutions, Cycles = EngineCycleCounter(EnginePositionId)
Bank = Modulo(Cycles, 2)
```

Call the counter on every fresh engine position, including stopped and
unsynchronized readings. It seeds at zero and counts forward crossings
of crank zero. Every two crossings count as one four-stroke cycle. Both
outputs are unsigned 32-bit counts. A stopped engine, lost position sync
or nonfinite position or speed resets both counts. Gaining or losing cam
sync alone preserves the count.

Keep successive readings less than 180 crank degrees apart so the counter
can distinguish a forward crossing from a backward correction. It ignores
duplicate and out-of-order ticks and cannot recover missed revolutions.

`Modulo(value, period)` wraps with the sign of the period, so
`Modulo(-10, 360)` returns 350. Integer results use the period's type.
Floating-point operands promote the result to float or double as in
`Divide`. A zero or nonfinite period returns NaN.

## Timing and feedback

[Controls.efig](../examples/Controls.efig) runs a simulated speed trace without
driving pins. Run `npm run efig -- validate examples/Controls.efig` to check it.

Read the timer once per sample group and share the tick across periods.

```efig
on Loop {
    CurrentTick = GetTick()
    Interval {
        Period: 0.05,
        RunImmediately: true,
        Child: Group {
            CoolantVoltage = AnalogPinRead { Pin: 346 }
        }
    }(CurrentTick)
}
```

`Interval` takes the current tick before any inputs forwarded to its child.
It caches the period in ticks when the program loads. It checks the deadline
when called and executes the child synchronously at most once. Missed periods
are skipped. A zero period runs on every call. The default first deadline
is phase-aligned, as used for CAN writes. `RunImmediately: true` also makes
the first call due without shifting the later deadlines.

Recompile programs that use `Interval`, including generated CAN writes, for
the matching firmware. Add the tick argument to hand-written intervals.

```efig
CurrentTick = GetTick()
DeltaTime5ms = DeltaTime { Period: 0.005 }(CurrentTick)
DeltaTime10ms = DeltaTime { Period: 0.010 }(CurrentTick)
```

Each `DeltaTime` returns zero on its first call, even on a deadline. Like
`Interval`, it schedules deadlines at half a period from tick zero and every
period thereafter. The 5 ms clock above targets 2.5, 7.5 and 12.5 ms, while
the 10 ms clock targets 5, 15 and 25 ms. Half ticks round down.

Between deadlines the result is zero. On a due call the result is actual
elapsed seconds since initialization or the last accepted update. A late
call skips missed deadlines and leaves the next deadline on the original
schedule. If less than half a period has elapsed, the operation skips that
deadline and carries the time forward. In older IR, rename `MinimumPeriod`
to `Period`. The period is now a target cadence, so an update may be shorter.

`DeltaTime(CurrentTick)` accepts every tick change. Unsigned subtraction
handles a timer rollover when the interval is shorter than one full timer
cycle. For an event-driven group, supply its capture tick or read a fresh tick
inside the group.

Programs using the earlier two-output `DeltaTime` must split the call as
shown above and recompile for the updated firmware.

| Operation | Behavior |
|---|---|
| `SlewRate(target, rise, fall, dt)` | Starts at the first finite target. Rise and fall are positive magnitudes in units per second. |
| `Integrator(input, gain, min, max, dt, reset)` | Adds `input * gain * dt` and clamps the stored sum. Reset holds the sum at zero within the limits. |
| `ExponentialFilter(input, tau, dt)` | Starts at the first finite input and moves by `dt / (tau + dt)` of the remaining difference. The time constant is in seconds. Zero bypasses filtering on accepted samples. |
| `Derivative(input, dt)` | Returns the change from the previous accepted sample per second. The first rate is zero. A nonfinite input clears the history. |
| [`WeightedDerivative`](#weighted-derivative) | Averages slopes from the current measurement to earlier measurements using a weight curve indexed by sample age. |
| `PID(P, I, D, Kp, Ki, Kd, min, max)` | Clamps `Kp * P + Ki * I + Kd * D`. Supply the three terms independently. For derivative on measurement, use a negative D gain with target minus measurement as the error. |

Keep a dedicated output variable for each slew limiter, integrator, filter and
derivative. Their outputs hold the last result between samples. At zero
`dt`, an integrator still honors reset and limits. The PID sum has no memory.
Set integrator bounds separately and use its reset input or gate integration
when needed. Clamping the final sum alone cannot prevent integral windup.

### Weighted derivative

To smooth the D term in Controls.efig, replace the `SpeedRate` line with

```efig
SpeedRate = WeightedDerivative {
    SampleCount: 16,
    TimeAxis: [0, 0.005, 0.010, 0.020],
    Weights: [1, 4, 2, 0]
}(Filtered, DeltaTime5ms)
```

Each slope is the change from a past measurement to the current one divided
by its age in seconds. The operation sums the actual intervals back to each
sample, linearly interpolates its weight, and returns the weighted mean of
the slopes. In this example a 7.5 ms sample has weight 3. Outside the axis
the nearest endpoint weight applies, so samples aged 20 ms or more here
have zero weight. The result is zero if no available sample has weight.

`TimeAxis` and `Weights` must have the same nonzero length. Times must be
finite, nonnegative and strictly increasing as 32-bit floats. Weights must
be finite and nonnegative with a positive finite sum. `SampleCount` is the
maximum number of past measurements retained. Each consumes eight bytes in
the state arena, so the example allocates 128 bytes for history.

For angle-based sampling, run the calculation once per new measurement
and pass the seconds since the preceding measurement. Size the history for
the fastest expected sampling rate. At 1 ms intervals, covering 20 ms
requires 20 past samples even with only four curve points. A nonfinite
signal clears the history. After the initial sample, a zero or invalid
`dt` holds the output and history.

## Generating a program from the editor

The editor saves the full project with `saveValue`. Its smaller `value` contains
the active selections, their settings, units and custom enums. The input and
output type filters stay in the controls. The editor passes `value` and the
application name to `generateIR` in [generateIR.js](../src/generateIR.js).

Each build creates a [ProgramBuilder](../src/IR/builder.js). The
[generators](../src/Generators) emit operations using symbolic names. For
example, an analog input can feed a polynomial that converts volts to pressure.
Both signals can have the same display name because their units distinguish
them. A reference in the same unit can share its source's storage. A conversion
or a scheduled snapshot needs a separate result.

The builder groups declarations by parent and hides scratch variables
from the dashboard. Use an isolated group for callbacks that
can interrupt another calculation and need their own scratch storage.
The compiler assigns numeric IDs to declarations for both GUI builds and
parsed programs. The live editor variable registry only serves the UI.

To inspect the open tune in the browser console without writing to a device, run

```js
const program = window.generateIR({ ...b.value, type: b.constructor.application })
const binary = window.compile(program, b.PinOverlay.pinOut.ProcessorDefinition)
```

Both **Burn** and **Burn IR** pass a compiled binary to the selected board.
ESP32 also receives the compressed GUI project during a normal **Burn**.
**Burn IR** leaves the saved GUI project on the ESP32 unchanged.
