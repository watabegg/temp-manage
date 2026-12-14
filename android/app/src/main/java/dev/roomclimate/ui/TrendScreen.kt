package dev.roomclimate.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

private data class PlotValue(val min: Double?,val max: Double?,val average: Double?,val count: Long,val gap: Boolean)
private fun SeriesBucket.value(panel: Int) = when(panel) {
    0 -> temperatureC.let { PlotValue(it.min,it.max,it.avg,it.count,it.gap) }
    1 -> outdoorTemperatureC.let { PlotValue(it.min,it.max,it.avg,it.count,it.gap) }
    else -> relativeHumidityPct.let { PlotValue(it.min,it.max,it.avg,it.count,it.gap) }
}
fun comfortBand(settings: SettingsValues, at: Instant): SettingsBand {
    val asleep=sleepWindow(at,settings.sleep.start,settings.sleep.end)!=null
    return when(settings.season) {
        CommonSeason.heat -> if(asleep)settings.comfortBands.heat.sleep else settings.comfortBands.heat.day
        CommonSeason.cool -> if(asleep)settings.comfortBands.cool.sleep else settings.comfortBands.cool.day
    }
}
@Composable fun Segments(labels: List<Int>, selected: Int, onSelect: (Int)->Unit) {
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(0.dp)) {
        labels.forEachIndexed { i,key ->
            OutlinedButton({onSelect(i)},Modifier.weight(1f).heightIn(min=48.dp).semantics { this.selected=selected==i },
                shape=when(i){0->androidx.compose.foundation.shape.RoundedCornerShape(topStart=12.dp,bottomStart=12.dp);labels.lastIndex->androidx.compose.foundation.shape.RoundedCornerShape(topEnd=12.dp,bottomEnd=12.dp);else->androidx.compose.foundation.shape.RoundedCornerShape(0.dp)},
                contentPadding=PaddingValues(4.dp),colors=ButtonDefaults.outlinedButtonColors(containerColor=if(selected==i)MaterialTheme.colorScheme.primaryContainer else Color.Transparent)) {Label(key)}
        }
    }
}
@Composable fun TrendScreen(vm: ClimateViewModel,state: ClimateState) {
    val hours by vm.rangeHours.collectAsStateWithLifecycle()
    TrendContent(state,hours){vm.series(it)}
}
@Composable fun TrendContent(state: ClimateState,hours: Int,onRange: (Int)->Unit) {
    Column(Modifier.padding(horizontal=20.dp,vertical=8.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Segments(listOf(R.string.trends_range_6h,R.string.trends_range_24h,R.string.trends_range_7d),listOf(6,24,168).indexOf(hours)){onRange(listOf(6,24,168)[it])}
        val series=state.series
        if(series==null || series.points.isEmpty()) {Label(R.string.trends_empty);return@Column}
        Text(stringResource(R.string.chart_period,localTime(series.from),localTime(series.to)),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
        (0..2).forEach {panel->
            if(panel>0)HorizontalDivider()
            ClimatePlot(series,state.settings?.settings,state.events,panel,hours==168)
        }
        Label(R.string.trends_legend_command)
        if(hours==168)Label(R.string.trends_min_max)
        Label(R.string.chart_command_count,commandsInRange(state.events,series).size)
        Text(stringResource(R.string.trend_cache_at,localTime(state.seriesUpdatedAt)),style=MaterialTheme.typography.bodySmall)
    }
}
fun commandsInRange(events: List<EventsItem>,series: SeriesResponse) = events.filterIsInstance<EventsItem.Command>().filter {
    val at=Instant.parse(it.data.dispatchedAt ?: it.data.preparedAt)
    at>=Instant.parse(series.from) && at<Instant.parse(series.to)
}

/** Separate axes, stepped comfort bands, explicit holes, and diamonds for sent commands. */
@Composable fun ClimatePlot(series: SeriesResponse,settings: SettingsValues?,events: List<EventsItem>,panel: Int=0,week: Boolean=false,mini: Boolean=false) {
    val points=series.points
    if(points.isEmpty()) {Label(R.string.trends_empty);return}
    var selected by remember(series,panel){mutableIntStateOf(-1)}
    val values=points.map{it.value(panel)}
    val valid=values.filter{it.count>0}
    val lo=valid.mapNotNull{it.min}.minOrNull();val hi=valid.mapNotNull{it.max}.maxOrNull()
    val count=values.sumOf{it.count}
    val average=if(count>0)values.sumOf{(it.average ?: 0.0)*it.count}/count else null
    val unit=stringResource(if(panel==2)R.string.unit_humidity else R.string.unit_temperature)
    val label=stringResource(when(panel){0->R.string.trends_panel_temp;1->R.string.trends_panel_outdoor;else->R.string.trends_panel_humidity})
    val bands=points.map {point->settings?.let{comfortBand(it,Instant.parse(point.at))}}
    val low=if(panel==2)0.0 else minOf(lo ?: 16.0,if(panel==0)bands.filterNotNull().minOfOrNull{it.minC} ?: 16.0 else lo ?: 0.0)-1
    val high=if(panel==2)100.0 else maxOf(hi ?: 24.0,if(panel==0)bands.filterNotNull().maxOfOrNull{it.maxC} ?: 24.0 else hi ?: 1.0)+1
    val commands=commandsInRange(events,series).filter{it.data.dispatchedAt!=null}
    val missing=values.indices.count {values[it].gap && (it==0 || !values[it-1].gap)}
    val summary=stringResource(R.string.chart_accessibility,localTime(series.from),localTime(series.to),label,number(lo),number(hi),unit,count,missing,commands.size)+
        if(panel==0 && bands.any{it!=null})stringResource(R.string.chart_band_summary,number(bands.filterNotNull().minOf{it.minC}),number(bands.filterNotNull().maxOf{it.maxC}))else ""
    val color=when(panel){0->MaterialTheme.colorScheme.primary;1->MaterialTheme.colorScheme.onSurfaceVariant;else->humidityColor()}
    val grid=MaterialTheme.colorScheme.outlineVariant;val hatch=MaterialTheme.colorScheme.outline
    val bandColor=MaterialTheme.colorScheme.primaryContainer;val commandColor=MaterialTheme.colorScheme.tertiary
    if(!mini)Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
        Text(label,style=MaterialTheme.typography.titleSmall)
        Text(stringResource(if(week)R.string.chart_average else R.string.chart_value,number(if(week)average else values.lastOrNull{it.average!=null}?.average),unit),style=MaterialTheme.typography.titleSmall,color=color)
    }
    Row(Modifier.fillMaxWidth()) {
        Canvas(Modifier.weight(1f).height(if(mini)92.dp else if(panel==0)145.dp else 95.dp).semantics{contentDescription=summary}
            .pointerInput(points.size){detectTapGestures{selected=(it.x/size.width*points.size).toInt().coerceIn(points.indices)}}) {
            val step=size.width/points.size;val height=size.height
            fun y(value: Double)=height-((value-low)/(high-low)*height).toFloat()
            fun x(i: Int)=(i+.5f)*step
            for(i in 0..2)drawLine(grid,Offset(0f,height*i/2),Offset(size.width,height*i/2),1f)
            if(panel==0)bands.forEachIndexed {i,band->if(band!=null)drawRect(bandColor,Offset(i*step,y(band.maxC)),Size(step,y(band.minC)-y(band.maxC)))}
            values.forEachIndexed {i,v->
                if(v.gap || v.average==null) {
                    val left=i*step;val right=(i+1)*step
                    drawRect(grid.copy(alpha=.2f),Offset(left,0f),Size(step,height))
                    var start=-height
                    while(start<step) {
                        val y1=maxOf(0f,-start);val y2=minOf(height,step-start)
                        if(y2>=y1)drawLine(hatch,Offset(left+start+y1,height-y1),Offset(left+start+y2,height-y2),1f)
                        start+=6.dp.toPx()
                    }
                }
                if(v.average!=null && !v.gap) {
                    if(week && v.min!=null && v.max!=null)drawLine(color.copy(alpha=.24f),Offset(x(i),y(v.min)),Offset(x(i),y(v.max)),step.coerceAtLeast(1f))
                    if(i>0 && !values[i-1].gap && values[i-1].average!=null)drawLine(color,Offset(x(i-1),y(values[i-1].average!!)),Offset(x(i),y(v.average)),2.dp.toPx(),pathEffect=if(panel==1)PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(),4.dp.toPx()))else null)
                    if(i==values.lastIndex)drawCircle(color,3.dp.toPx(),Offset(x(i),y(v.average)))
                }
            }
            if(panel==0) {
                val from=Instant.parse(series.from).toEpochMilli();val duration=(Instant.parse(series.to).toEpochMilli()-from).coerceAtLeast(1)
                commands.forEach {event->
                    val at=Instant.parse(event.data.dispatchedAt).toEpochMilli();val mx=(at-from).toFloat()/duration*size.width
                    val index=((at-from).toDouble()/duration*points.size).toInt().coerceIn(points.indices)
                    val my=values[index].average?.let{y(it)} ?: (height/2);val r=4.dp.toPx()
                    drawPath(Path().apply{moveTo(mx,my-r);lineTo(mx+r,my);lineTo(mx,my+r);lineTo(mx-r,my);close()},commandColor)
                }
            }
            if(selected in points.indices)drawLine(hatch,Offset(x(selected),0f),Offset(x(selected),height),1.dp.toPx())
        }
        Column(Modifier.padding(start=4.dp).height(if(mini)92.dp else if(panel==0)145.dp else 95.dp),verticalArrangement=Arrangement.SpaceBetween) {
            listOf(high,(high+low)/2,low).forEach{Text(number(it),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
        }
    }
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
        listOf(series.from,points[points.size/2].at,series.to).forEach{Text(chartTime(it,week),style=MaterialTheme.typography.labelSmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
    }
    if(!mini) {
        Text(stringResource(R.string.trends_7d_summary,number(average),number(lo),number(hi),unit,stringResource(if(panel==1)R.string.chart_estimated else R.string.chart_acquired),count),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        if(missing>0)Text(stringResource(R.string.chart_gaps,missing),style=MaterialTheme.typography.bodySmall)
        if(selected in points.indices)Text(stringResource(R.string.trend_point,localTime(points[selected].at),number(values[selected].average),number(values[selected].min),number(values[selected].max),values[selected].count),style=MaterialTheme.typography.bodyMedium)
    }
}
fun chartTime(value: String,week: Boolean=false): String = java.time.format.DateTimeFormatter.ofPattern(if(week)"M/d" else "H:mm",java.util.Locale.JAPAN).withZone(java.time.ZoneId.of("Asia/Tokyo")).format(Instant.parse(value))
