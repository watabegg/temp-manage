package dev.roomclimate.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant
import kotlin.math.*

private data class PlotValue(val min: Double?,val max: Double?,val average: Double?,val count: Long,val gap: Boolean)
@Composable fun TrendScreen(vm: ClimateViewModel,state: ClimateState) {
    val hours by vm.rangeHours.collectAsStateWithLifecycle()
    var selected by remember(state.series){mutableIntStateOf(0)}
    Row(Modifier.padding(horizontal=16.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        listOf(6 to R.string.trend_range_6h,24 to R.string.trend_range_24h,168 to R.string.trend_range_7d).forEach{(range,label)->
            FilterChip(hours==range,{vm.series(range)},label={Label(label)},modifier=Modifier.weight(1f).heightIn(min=48.dp))
        }
    }
    val series=state.series
    if(series==null || series.points.isEmpty()){Section(R.string.nav_trend){Label(R.string.trend_empty)};return}
    val points=series.points
    val index=selected.coerceIn(points.indices)
    if(points.size>1)Slider(index.toFloat(),{selected=it.roundToInt().coerceIn(points.indices)},valueRange=0f..points.lastIndex.toFloat(),steps=(points.size-2).coerceAtLeast(0),modifier=Modifier.padding(horizontal=16.dp))
    listOf(0,1,2).forEach { panel ->
        val values=points.map { when(panel){
            0->it.temperatureC.let{v->PlotValue(v.min,v.max,v.avg,v.count,v.gap)}
            1->it.outdoorTemperatureC.let{v->PlotValue(v.min,v.max,v.avg,v.count,v.gap)}
            else->it.relativeHumidityPct.let{v->PlotValue(v.min,v.max,v.avg,v.count,v.gap)}
        } }
        val label=when(panel){0->R.string.trend_indoor_title;1->R.string.trend_outdoor_title;else->R.string.trend_humidity_title}
        val valid=values.filter{!it.gap && it.average!=null}
        val lo=valid.mapNotNull{it.min}.minOrNull();val hi=valid.mapNotNull{it.max}.maxOrNull()
        val summary=stringResource(R.string.trend_summary,localTime(series.from),localTime(series.to),number(lo),number(hi),values.sumOf{it.count},values.count{it.gap})
        Section(label) {
            Label(when(panel){0->if(hours==168)R.string.trend_indoor_note_7d else R.string.trend_indoor_note;1->R.string.outdoor_estimate_label;else->R.string.trend_humidity_ref})
            if(panel==0)Label(R.string.trend_current_band)
            val value=values[index]
            Label(R.string.trend_point,localTime(points[index].at),number(value.average),number(value.min),number(value.max),value.count)
            val bands=points.map { point ->
                state.settings?.settings?.let {settings->
                    val sleep=sleepWindow(Instant.parse(point.at),settings.sleep.start,settings.sleep.end)!=null
                    when(settings.season){CommonSeason.heat->if(sleep)settings.comfortBands.heat.sleep else settings.comfortBands.heat.day;CommonSeason.cool->if(sleep)settings.comfortBands.cool.sleep else settings.comfortBands.cool.day}
                }
            }
            val low=if(panel==2)0.0 else minOf(lo ?: 0.0,if(panel==0)bands.filterNotNull().minOfOrNull{it.minC} ?: (lo ?: 0.0) else (lo ?: 0.0))-1
            val high=if(panel==2)100.0 else maxOf(hi ?: 1.0,if(panel==0)bands.filterNotNull().maxOfOrNull{it.maxC} ?: (hi ?: 1.0) else (hi ?: 1.0))+1
            val color=when(panel){0->MaterialTheme.colorScheme.primary;1->MaterialTheme.colorScheme.onSurfaceVariant;else->MaterialTheme.colorScheme.tertiary}
            val grid=MaterialTheme.colorScheme.outlineVariant;val marker=MaterialTheme.colorScheme.onSurface;val bandColor=MaterialTheme.colorScheme.primary.copy(alpha=.14f)
            Canvas(Modifier.fillMaxWidth().height(150.dp).semantics { contentDescription=summary }
                .pointerInput(points.size){detectTapGestures {selected=(it.x/size.width*points.size).toInt().coerceIn(points.indices)}}
                .pointerInput(points.size){detectDragGestures {change,_->change.consume();selected=(change.position.x/size.width*points.size).toInt().coerceIn(points.indices)}}) {
                val width=size.width;val height=size.height;val step=width/points.size
                fun y(v: Double)=height-((v-low)/(high-low)*height).toFloat()
                fun x(i: Int)=(i+.5f)*step
                for(i in 0..4)drawLine(grid,Offset(0f,height*i/4),Offset(width,height*i/4),1f)
                if(panel==0)bands.forEachIndexed {i,band->if(band!=null)drawRect(bandColor,Offset(i*step,y(band.maxC)),androidx.compose.ui.geometry.Size(step,y(band.minC)-y(band.maxC)))}
                if(panel==2)listOf(35.0,65.0).forEach{drawLine(grid,Offset(0f,y(it)),Offset(width,y(it)),2f,pathEffect=PathEffect.dashPathEffect(floatArrayOf(6f,5f)))}
                values.forEachIndexed {i,v->
                    if(v.gap || v.average==null) {
                        drawRect(grid.copy(alpha=.2f),Offset(i*step,0f),androidx.compose.ui.geometry.Size(step.coerceAtLeast(1f),height))
                        if(i==0 || !values[i-1].gap)drawLine(grid,Offset(i*step,height),Offset((i*step+20f).coerceAtMost(width),0f),1f)
                    } else {
                        if(hours==168 && v.min!=null && v.max!=null)drawLine(color.copy(alpha=.25f),Offset(x(i),y(v.min)),Offset(x(i),y(v.max)),step.coerceAtLeast(1f))
                        drawCircle(color,1.5f,Offset(x(i),y(v.average)))
                        if(i>0 && !values[i-1].gap && values[i-1].average!=null)drawLine(color,Offset(x(i-1),y(values[i-1].average!!)),Offset(x(i),y(v.average)),2.dp.toPx())
                    }
                }
                drawLine(marker.copy(alpha=.6f),Offset(x(index),0f),Offset(x(index),height),1.dp.toPx())
                if(panel==0 && hours!=168) {
                    val from=Instant.parse(series.from).toEpochMilli();val duration=Instant.parse(series.to).toEpochMilli()-from
                    state.events.filterIsInstance<EventsItem.Command>().forEach {event->
                        val at=Instant.parse(event.data.dispatchedAt ?: event.data.preparedAt).toEpochMilli()
                        if(at in from..(from+duration)) {
                            val mx=(at-from).toFloat()/duration*width;val my=12.dp.toPx();val radius=4.dp.toPx()
                            when {
                                event.data.result==CommonCommandResult.outcome_unknown->{val path=Path().apply{moveTo(mx,my-radius);lineTo(mx+radius,my);lineTo(mx,my+radius);lineTo(mx-radius,my);close()};drawPath(path,marker,style=Stroke(1.5.dp.toPx()));drawLine(marker,Offset(mx,my+radius),Offset(mx,height),1f,pathEffect=PathEffect.dashPathEffect(floatArrayOf(4f,5f)))}
                                event.data.source==CommandRecordSource.manual->drawCircle(marker,radius,Offset(mx,my),style=Stroke(1.5.dp.toPx()))
                                event.data.desiredState.power==DesiredAcStatePower.off->drawRect(marker,Offset(mx-radius,my-radius),androidx.compose.ui.geometry.Size(radius*2,radius*2))
                                else->{val path=Path().apply{moveTo(mx,my-radius);lineTo(mx+radius,my+radius);lineTo(mx-radius,my+radius);close()};drawPath(path,marker)}
                            }
                        }
                    }
                }
            }
            Label(R.string.trend_axis,number(low),number((low+high)/2),number(high))
            Label(R.string.trend_axis,localTime(series.from),localTime(points[index].at),localTime(series.to))
            Text(summary,style=MaterialTheme.typography.labelSmall)
            if(values.any{it.gap})Label(R.string.trend_gap)
        }
    }
    Section(R.string.nav_trend) {
        Label(R.string.trend_markers)
        Label(R.string.trend_command_count,state.events.filterIsInstance<EventsItem.Command>().size)
        Label(R.string.trend_cache_at,localTime(state.seriesUpdatedAt))
    }
}
