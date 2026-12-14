package dev.roomclimate.ui

import android.Manifest
import android.graphics.PointF
import android.view.MotionEvent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.*
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.graphics.drawable.toBitmap
import androidx.lifecycle.*
import androidx.lifecycle.compose.LocalLifecycleOwner
import dev.roomclimate.R
import dev.roomclimate.data.LocalConfig
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.*
import org.maplibre.android.style.layers.*
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.android.tile.TileOperation
import org.maplibre.geojson.Point
import org.maplibre.geojson.Polygon
import kotlin.math.*

data class HomePin(val lat:Double,val lon:Double) {
    fun coordinate()=LatLng(lat,lon)
    fun point()=Point.fromLngLat(lon,lat)
    // Spherical direct geodesic, with a closed ring in longitude/latitude order.
    fun ring(meters:Float):List<Point> {
        val a=Math.toRadians(lat)
        val radius=meters/6371008.8
        val points=List(96) { i ->
            val bearing=2*PI*i/96
            val b=asin(sin(a)*cos(radius)+cos(a)*sin(radius)*cos(bearing))
            val delta=atan2(sin(bearing)*sin(radius)*cos(a),cos(radius)-sin(a)*sin(b))
            Point.fromLngLat(lon+Math.toDegrees(delta),Math.toDegrees(b))
        }
        return points+points.first()
    }
}

@Composable fun HomeLocationForm(vm:ClimateViewModel,cfg:LocalConfig,onSaved:()->Unit={vm.back()}) {
    val context=LocalContext.current
    var center by remember { mutableStateOf<HomePin?>(null) }
    fun locate() {
        center=null
        vm.currentLocation { lat,lon -> center=HomePin(lat,lon) }
    }
    val request=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        vm.foreground(context)
        if(vm.graph.presence.precise()) locate()
    }
    HomeMapEditor(cfg,center,{
        if(vm.graph.presence.precise()) locate()
        else request.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))
    }) { pin,inner,outer -> vm.saveHome(pin,inner,outer,context,onSaved) }
}

@Composable fun HomeMapEditor(cfg:LocalConfig,center:HomePin?,locate:()->Unit,save:(HomePin,Float,Float)->Unit) {
    var pin by remember(cfg.latitude,cfg.longitude) { mutableStateOf(if(cfg.homeConfigured)HomePin(cfg.latitude!!,cfg.longitude!!) else null) }
    var inner by remember { mutableFloatStateOf(cfg.innerM) }
    var outer by remember { mutableFloatStateOf(cfg.outerM) }
    var attempt by remember { mutableIntStateOf(0) }
    val inspection=LocalInspectionMode.current
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp),verticalArrangement=Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically) {
            Text(stringResource(R.string.setup_home_heading),style=MaterialTheme.typography.titleMedium)
            TextButton(locate) { Glyph(ClimateGlyph.Locate);Label(R.string.setup_home_use_current) }
        }
        key(attempt) {
            var failed by remember { mutableStateOf(inspection) }
            Box(Modifier.fillMaxWidth().height(320.dp).background(MaterialTheme.colorScheme.surfaceVariant)) {
                if(!inspection) PinMap(pin,center,inner,outer,{pin=it},{failed=true})
                if(failed) Button({attempt++},Modifier.align(Alignment.Center)){Label(R.string.common_retry)}
            }
        }
        val uri=LocalUriHandler.current
        FlowRow(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            listOf("OpenFreeMap" to "https://openfreemap.org/", "© OpenMapTiles" to "https://openmaptiles.org/",
                "Data from OpenStreetMap" to "https://www.openstreetmap.org/copyright").forEach { (name,url) ->
                Text(name,Modifier.clickable { uri.openUri(url) }.padding(vertical=4.dp),style=MaterialTheme.typography.labelSmall)
            }
        }
        Label(R.string.setup_home_radius_inner,inner.toInt())
        Slider(inner,{inner=it.roundToInt().toFloat()},valueRange=100f..max(101f,outer-1),enabled=outer>101f)
        Label(R.string.setup_home_radius_outer,outer.toInt())
        Slider(outer,{outer=it.roundToInt().toFloat()},valueRange=min(inner+1,1999f)..2000f,enabled=inner<1999f)
        Action(R.string.common_save,pin!=null,filled=true){pin?.let{save(it,inner,outer)}}
    }
}

@Suppress("ClickableViewAccessibility")
@Composable private fun PinMap(pin:HomePin?,center:HomePin?,inner:Float,outer:Float,select:(HomePin)->Unit,fail:()->Unit) {
    val context=LocalContext.current
    val resources=LocalResources.current
    val lifecycle=LocalLifecycleOwner.current.lifecycle
    val current by rememberUpdatedState(pin)
    var map by remember(lifecycle) { mutableStateOf<MapLibreMap?>(null) }
    val view=remember(lifecycle) {
        MapLibre.getInstance(context)
        MapView(context,MapLibreMapOptions.createFromAttributes(context,null).textureMode(true))
    }
    AndroidView({view},Modifier.fillMaxSize())
    DisposableEffect(view,lifecycle) {
        var disposed=false
        view.onCreate(null)
        val observer=LifecycleEventObserver { _,event -> when(event) {
            Lifecycle.Event.ON_START -> view.onStart()
            Lifecycle.Event.ON_RESUME -> view.onResume()
            Lifecycle.Event.ON_PAUSE -> view.onPause()
            Lifecycle.Event.ON_STOP -> view.onStop()
            else -> Unit
        }}
        lifecycle.addObserver(observer)
        view.addOnDidFailLoadingMapListener { if(!disposed)fail() }
        view.addOnTileActionListener { operation,_,_,_,_,_,_ ->
            if(operation==TileOperation.Error)view.post { if(!disposed)fail() }
        }
        view.getMapAsync { ready ->
            if(disposed)return@getMapAsync
            ready.moveCamera(CameraUpdateFactory.newLatLngZoom(pin?.coordinate() ?: LatLng(35.6812,139.7671),if(pin==null)10.0 else 14.5))
            ready.addOnMapClickListener { select(HomePin(it.latitude,it.longitude));true }
            ready.setStyle("https://tiles.openfreemap.org/styles/liberty") { style ->
                if(disposed)return@setStyle
                for(id in listOf("outer","inner")) {
                    val color=if(id=="inner")"#0E6668" else "#364BA0"
                    style.addSource(GeoJsonSource(id))
                    style.addLayer(FillLayer("$id-fill",id).withProperties(fillColor(color),fillOpacity(.14f)))
                    style.addLayer(LineLayer("$id-line",id).withProperties(lineColor(color),lineWidth(2f)))
                }
                val icon=requireNotNull(resources.getDrawable(R.drawable.ic_location_on,context.theme)).mutate()
                icon.setTint(0xffa42211.toInt())
                style.addImage("home-pin",icon.toBitmap())
                style.addSource(GeoJsonSource("home"))
                style.addLayer(SymbolLayer("pin","home").withProperties(iconImage("home-pin"),iconAnchor("bottom"),iconSize(1.6f),iconAllowOverlap(true)))
                map=ready
            }
            var dragging=false
            val reach=24*resources.displayMetrics.density
            view.setOnTouchListener { v,e ->
                if(e.actionMasked==MotionEvent.ACTION_DOWN) {
                    v.parent.requestDisallowInterceptTouchEvent(true)
                    val p=current?.let{ready.projection.toScreenLocation(it.coordinate())}
                    dragging=p!=null && abs(e.x-p.x)<reach && abs(e.y-p.y+reach)<reach
                }
                if(dragging && e.actionMasked==MotionEvent.ACTION_MOVE) {
                    val p=ready.projection.fromScreenLocation(PointF(e.x,e.y+reach))
                    select(HomePin(p.latitude,p.longitude))
                }
                dragging
            }
        }
        onDispose {
            disposed=true
            lifecycle.removeObserver(observer)
            if(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))view.onPause()
            if(lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))view.onStop()
            view.onDestroy()
        }
    }
    LaunchedEffect(map,center) {
        if(center!=null)map?.animateCamera(CameraUpdateFactory.newLatLngZoom(center.coordinate(),14.5))
    }
    LaunchedEffect(map,pin,inner,outer) {
        val style=map?.style ?: return@LaunchedEffect
        if(pin!=null) {
            style.getSourceAs<GeoJsonSource>("home")?.setGeoJson(pin.point())
            for((id,r) in listOf("inner" to inner,"outer" to outer))
                style.getSourceAs<GeoJsonSource>(id)?.setGeoJson(Polygon.fromLngLats(listOf(pin.ring(r))))
        }
    }
}
